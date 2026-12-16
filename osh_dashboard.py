#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
職安法規觀測站 — 合併版儀表板

三個功能合一：
  - 最新動態：從官方新聞列表頁抓取，跨來源去重
  - 現行法規總覽：38 筆職安子法規清單，支援分類篩選、近期修正標示
  - 快速情境查詢：依作業情境索引相關法規

使用方式：
    python osh_dashboard.py                          # 只更新新聞
    python osh_dashboard.py --law-xml law.xml         # 新聞 + 用官方 XML 更新法規總覽
    python osh_dashboard.py --debug                   # 印出新聞來源實際抓到的內容
    python osh_dashboard.py -o docs/index.html        # 輸出到指定路徑

法規 XML 取得方式（請勿寫程式對查詢頁面爬取）：
    全國法規資料庫「公開資料下載」→ 法律資料檔下載（XML）
    或政府資料開放平台 https://data.gov.tw/dataset/18289
"""

import argparse
import json
import os
import re
import sys
import urllib.robotparser

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import urljoin, urlparse

import ssl
from html import escape as _html_escape

try:
    import certifi
    import requests
    from bs4 import BeautifulSoup
    from requests.adapters import HTTPAdapter
except ImportError:
    print("缺少套件，請先執行：pip install requests beautifulsoup4", file=sys.stderr)
    sys.exit(1)


# ============================================================
# 共用設定
# ============================================================

# 專業資料表（事業分類、試算附表、情境、對照表…）放在 data/*.json，修正法規時只要改資料檔
DATA_DIR = Path(__file__).resolve().parent / "data"


def load_data(name: str):
    """讀取 data/<name>.json："_說明" 是給人看的註解，"data" 是內容。"""
    path = DATA_DIR / f"{name}.json"
    try:
        return json.loads(path.read_text(encoding="utf-8"))["data"]
    except (OSError, ValueError, KeyError) as e:
        raise SystemExit(f"資料表 {path} 讀取失敗：{e}")



OSH_KEYWORDS = [
    "職業安全衛生", "職安法", "職安署", "職安卡", "勞工安全衛生", "職業災害", "職業病",
    "勞工健康", "母性健康", "勞動檢查", "危險性工作場所", "危險性機械",
    "職場霸凌", "缺氧症", "有機溶劑中毒", "鉛中毒", "特定化學物質",
    "粉塵危害", "危害性化學品", "營造安全衛生", "高架作業", "高溫作業",
    "重體力勞動", "精密作業", "高壓氣體勞工", "異常氣壓", "碼頭裝卸",
    "礦場安全", "礦場職業衛生", "船舶清艙", "鍋爐及壓力容器", "起重升降機具",
    "作業環境監測", "容許暴露標準", "局限空間", "熱危害", "工程安全",
    # 職安署新聞常見詞
    "作業安全", "工安", "職場健康", "安全衛生管理", "職災", "風險評估",
    "排氣裝置", "防護具", "安全訓練", "勞動檢查機構", "職場心理健康",
]
EXCLUDE_STATUS_KEYWORDS = ["廢止", "停止適用"]

# 法規收錄範圍：依 XML「法規類別」判斷，避免名稱關鍵字誤收他部會法規（如食品安全衛生管理法）
# 核心目：整目收錄（不需名稱命中關鍵字）；周邊目：名稱須命中 OSH_KEYWORDS；其他類別一律不收
OSH_CORE_LAW_CATEGORIES = ("勞動部＞職業安全衛生目", "勞動部＞勞動檢查目")
OSH_EDGE_LAW_CATEGORIES = ("勞動部＞勞動保險目", "經濟部＞地礦目")

# 依法規名稱歸類（由上而下取第一個命中者；對應 CATEGORIES）
CATEGORY_RULES = [
    ("職業災害", ("職業災害", "職災", "職業病", "職業傷病", "職能復健", "失能", "重建", "重返職場")),
    ("化學品安全", ("化學", "有機溶劑", "鉛中毒", "特定化學物質", "容許暴露", "製程安全")),
    ("營造工程", ("營造", "工程")),
    ("機械設備", ("機械", "設備", "鍋爐", "壓力容器", "起重", "升降機", "吊籠", "機器人", "產品", "構造規格", "驗證")),
    ("特殊作業", ("礦場", "碼頭", "船舶", "林場", "高架", "高溫", "異常氣壓", "缺氧", "局限空間", "高壓氣體", "重體力", "精密作業")),
    ("職業衛生", ("健康", "母性", "妊娠", "霸凌", "粉塵", "噪音", "石綿", "視機能", "體格")),
    ("作業環境", ("作業環境", "設施規則", "設施標準", "標示")),
    ("管理制度", ("管理", "檢查", "訓練", "顧問", "獎勵", "補助", "評核", "施行細則", "職業安全衛生法")),
]

# 職災案例災害類型（由標題判斷，由上而下取第一個命中者）與對應的主要法規
CASE_HAZARDS = [
    {"type": "墜落滾落", "words": ("墜落", "跌落", "滾落", "跌倒"),
     "laws": ["營造安全衛生設施標準", "職業安全衛生設施規則", "高架作業勞工保護措施標準"]},
    {"type": "物體飛落", "words": ("飛落", "落下", "掉落"),
     "laws": ["營造安全衛生設施標準", "起重升降機具安全規則", "職業安全衛生設施規則"]},
    {"type": "倒塌崩塌", "words": ("倒塌", "崩塌", "坍塌", "倒崩"),
     "laws": ["營造安全衛生設施標準", "職業安全衛生設施規則"]},
    {"type": "被夾被捲", "words": ("被夾", "被捲", "捲入", "夾擊"),
     "laws": ["職業安全衛生設施規則", "機械設備器具安全標準"]},
    {"type": "感電", "words": ("感電", "觸電", "電擊"),
     "laws": ["職業安全衛生設施規則"]},
    {"type": "被撞交通", "words": ("被撞", "撞擊", "輾壓", "交通事故", "車禍"),
     "laws": ["職業安全衛生設施規則", "起重升降機具安全規則"]},
    {"type": "高溫熱危害", "words": ("高溫", "中暑", "熱危害", "燙傷", "灼傷"),
     "laws": ["高溫作業勞工作息時間標準", "職業安全衛生設施規則"]},
    {"type": "缺氧中毒", "words": ("缺氧", "中毒", "窒息", "局限空間"),
     "laws": ["缺氧症預防規則", "有機溶劑中毒預防規則", "特定化學物質危害預防標準"]},
    {"type": "火災爆炸", "words": ("火災", "爆炸", "燃燒"),
     "laws": ["職業安全衛生設施規則", "危害性化學品標示及通識規則"]},
]
# ============================================================
# 事業義務試算：事業之分類（職業安全衛生管理辦法第2條附表一）
# 附表為 PDF，不在法規 XML 內，須人工維護；ref 標附表一編號，alias 為現行行業名稱：
#   第二、三類取自職安署「危害風險第二類及第三類參考事業一覽表」（111.01.06），
#   第一類無官方對照，依行政院主計總處行業統計分類補常用名稱
# ============================================================
_C1, _C2, _C3 = "附表一 一、", "附表一 二、", "參考事業一覽表 第三類"
BUSINESS_CLASSES = load_data("business_classes")

# 附表一中以「工作場所／機關性質」認定的項目（無法由行業名稱判斷，由使用者勾選；符合者提高為該類）
BUSINESS_SITES = load_data("business_sites")

# 職業安全衛生管理辦法 附表二（第3條）、附表二之一（第6條）：至少應置之職業安全衛生人員
# rows：[勞工人數下限, 上限(None=以上), 應置人員]
OSH_STAFFING = load_data("osh_staffing")

# 試算資料是依下列官方附件（全國法規資料庫 FileId）人工整理；附件換檔代表附表可能已修正，需人工重新核對
DUTY_ATTACHMENTS = load_data("duty_attachments")
ATTACH_CHECK = Path("osh_attachment_check.json")

# 勞工健康保護規則之勞工健康服務人力配置，現行版與已公布未施行版並列：
#   effective：施行日（空白＝現行）；until：適用至該日（過了就不再顯示）
#   art13_requires_no_special：第 13 條健康管理方案是否限「未具特別危害健康作業」
# 110 年版附表取自行政院公報第 27 卷第 243 期（110.12.22），全國法規資料庫的歷史版本頁不含附表
HEALTH_SERVICE_RULES = load_data("health_service_rules")

# 介面圖示對照表（唯一來源）：介面用「用途代號」標記 <i data-ic="代號">，代號對應 Tabler Icons 名稱；
# 新增功能時在這裡加一筆即可。圖示字型載入失敗時，純圖示按鈕會改顯示文字（見前端 applyIcons）
UI_ICONS = load_data("ui_icons")


# 可調整的參數放在 osh_config.json（缺少的欄位用下列預設值補上；命令列參數可再覆寫）
CONFIG_PATH = Path("osh_config.json")
DEFAULT_CONFIG = {
    "dashboard_url": "https://upyoung-jefflein.github.io/osh-dashboard-/",
    "detect_days_options": [7, 14, 30, 60],   # 「近 N 天偵測到異動」可選天數
    "detect_days_default": 14,
    "email_max_changed_laws": 12,              # 通知信最多詳列幾部異動法規
    "email_max_articles_per_law": 8,           # 每部法規最多列幾條條文差異
    # 資料來源監控：超過幾天沒成功就亮紅燈（依來源種類）；連續失敗但仍在天數內為黃燈
    "health_stale_days": {"news": 3, "drafts": 7, "law_xml": 4, "attachments": 8, "inspection": 45},
    "update_schedule": "每日 09:00 自動更新",   # 頁尾顯示的更新頻率（實際排程見 workflow 與本機工作排程器）
}


def load_config(path: Path = CONFIG_PATH) -> dict:
    cfg = dict(DEFAULT_CONFIG)
    cfg.update({k: json.loads(json.dumps(v)) for k, v in globals().get("_CODE_DEFAULTS", {}).items()})
    if path.exists():
        try:
            cfg.update(json.loads(path.read_text(encoding="utf-8")))
        except Exception as e:
            print(f"設定檔 {path} 讀取失敗，改用預設值：{e}", file=sys.stderr)
    return cfg


USER_AGENT = "OSHDashboardBot/1.0 (+local personal use script)"

# 連線一律驗證憑證。設定檔 tls_mode：
#   relaxed（預設）只放寬 X.509 嚴格檢查：部分政府網站憑證缺「主體金鑰識別碼」等欄位，新版 Python 的嚴格檢查會拒絕
#   strict 完整檢查；off 不檢查（只在網站憑證壞掉時暫時使用）
TLS_MODE = "relaxed"
TLS_MODES = ("relaxed", "strict", "off")
_HTTP_SESSIONS: dict = {}


class _TLSAdapter(HTTPAdapter):
    def __init__(self, relax_strict: bool, **kwargs):
        self._relax_strict = relax_strict
        super().__init__(**kwargs)

    def init_poolmanager(self, *args, **kwargs):
        ctx = ssl.create_default_context(cafile=certifi.where())
        if self._relax_strict:
            ctx.verify_flags &= ~getattr(ssl, "VERIFY_X509_STRICT", 0)
        kwargs["ssl_context"] = ctx
        return super().init_poolmanager(*args, **kwargs)


def http() -> "requests.Session":
    """共用的連線（帶 User-Agent，依 tls_mode 驗證憑證）；設定改變時自動換用對應的連線。"""
    mode = TLS_MODE
    if mode not in TLS_MODES:
        print(f"設定檔 tls_mode「{mode}」無效（可用：{'、'.join(TLS_MODES)}），改用 relaxed", file=sys.stderr)
        mode = "relaxed"
    if mode not in _HTTP_SESSIONS:
        s = requests.Session()
        s.headers["User-Agent"] = USER_AGENT
        if mode == "off":
            import urllib3
            urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
            s.verify = False
        else:
            s.mount("https://", _TLSAdapter(relax_strict=(mode == "relaxed")))
        _HTTP_SESSIONS[mode] = s
    return _HTTP_SESSIONS[mode]
DATE_PATTERN = re.compile(r"(20\d{2})[.\-/年](\d{1,2})[.\-/月](\d{1,2})")

SOURCES = [
    # type="osha_list"：勞動部／職安署網站列表頁（兩站 RSS 已於 2026-11-18 下架，改抓列表頁）；type="rss" 保留供日後其他來源使用
    # source_type：news/notice/event/case 決定前端預設顯示
    {"name": "勞動部新聞稿",    "org": "勞動部",              "url": "https://www.mol.gov.tw/1607/1632/1633/lpsimplelist?pageSize=40",                          "type": "osha_list", "source_type": "news"},
    {"name": "職安署新聞稿",    "org": "勞動部職業安全衛生署", "url": "https://www.osha.gov.tw/48110/48417/48419/lpsimplelist?pageSize=40",                     "type": "osha_list", "source_type": "news"},
    {"name": "職安署公布欄",    "org": "勞動部職業安全衛生署", "url": "https://www.osha.gov.tw/48110/48417/48423/lpsimplelist?pageSize=40",                     "type": "osha_list", "source_type": "notice"},
    {"name": "職安署活動訊息",  "org": "勞動部職業安全衛生署", "url": "https://www.osha.gov.tw/48110/48417/48425/lpsimplelist?pageSize=40",                     "type": "osha_list", "source_type": "event"},
    {"name": "勞動部公布欄",    "org": "勞動部",              "url": "https://www.mol.gov.tw/1607/1632/2665/lpsimplelist?pageSize=40",                          "type": "osha_list", "source_type": "notice"},
    # 原「教育訓練」節點已改為職災案例宣導且無 RSS；教育訓練改導向 trains.osha.gov.tw 報名系統，不再收錄
    {"name": "職災案例宣導",    "org": "勞動部職業安全衛生署", "url": "https://www.osha.gov.tw/48110/48417/48427/lpsimplelist?pageSize=40", "type": "osha_list", "source_type": "case"},
]
# 每次抓取只拿到各來源最新一頁，累積存檔才看得到較早的動態
NEWS_ARCHIVE = Path("osh_news_archive.json")
NEWS_ARCHIVE_DAYS = 365
# 快取中沒有的法規，最新異動日期在這幾天內才當作「新增法規」寄通知；更舊的是收錄規則改變補進來的
NEW_LAW_NOTIFY_DAYS = 30

LAW_XML_URLS = [
    ("https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?DType=XML&AuData=CM", "law_data_cmd.xml"),   # 命令（規則/辦法/標準）
    ("https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?DType=XML&AuData=CF", "law_data_act.xml"),   # 法律（職業安全衛生法等）
]

REG_SOURCE = "https://law.moj.gov.tw/"
REG_SOURCE_EN = "https://law.moj.gov.tw/Eng/LawClass/LawAll.aspx"

_MOL = "勞動部"
_OSHA = "勞動部職業安全衛生署"
STATIC_REGISTRY = load_data("static_registry")

STATIC_DIRECTIVES = load_data("static_directives")

TIER_LABEL = {"act": "法律", "reg": "法規命令", "dir": "行政規則", "notice": "公告", "guide": "技術指引"}

# 法規分類（決定顯示順序）
CATEGORIES = ["管理制度", "作業環境", "職業衛生", "化學品安全", "機械設備", "特殊作業", "營造工程", "職業災害"]

# 合規稽核 Checklist（每筆法規的可勾選稽核項目）
CHECKLISTS = load_data("checklists")


# 情境快速查詢
QUICK_SCENARIOS = load_data("quick_scenarios")




# ============================================================
# 職業安全衛生專業數據表
# ============================================================

# ── 罰則金額解析工具 ──────────────────────────────────────────
_ZH_DIGITS = {'零':0,'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9}
_ZH_MULTS  = {'十':10,'百':100,'千':1000}

def _zh_to_num(s: str) -> int:
    s = s.strip()
    if re.match(r'^\d+$', s):
        return int(s)
    result, curr = 0, 0
    for ch in s:
        if ch in _ZH_DIGITS:
            curr = _ZH_DIGITS[ch]
        elif ch in _ZH_MULTS:
            if curr == 0 and ch == '十':
                curr = 1
            result += curr * _ZH_MULTS[ch]
            curr = 0
    return result + curr

def _parse_penalty_detail(art_no: str, content: str) -> dict:
    """從條文內容萃取結構化罰則資訊（罰鍰金額、刑責、義務主體）"""
    entry: dict = {
        "no": art_no, "text": content[:400],
        "fine_min": None, "fine_max": None,
        "criminal": None, "liable": [], "repeated": False,
    }
    # X萬元以上Y萬元以下
    m = re.search(
        r'(?:新臺幣|處)\s*([零一二三四五六七八九十百千\d]+)萬元以上\s*([零一二三四五六七八九十百千\d]+)萬元以下罰鍰',
        content)
    if m:
        entry["fine_min"] = _zh_to_num(m.group(1))
        entry["fine_max"] = _zh_to_num(m.group(2))
    else:
        m2 = re.search(
            r'(?:新臺幣|處|科)\s*([零一二三四五六七八九十百千\d]+)萬元以下罰鍰',
            content)
        if m2:
            entry["fine_max"] = _zh_to_num(m2.group(1))
        else:
            m3 = re.search(
                r'(?:新臺幣|處|科)\s*([零一二三四五六七八九十百千\d]+)千元以下罰鍰',
                content)
            if m3:
                entry["fine_max"] = round(_zh_to_num(m3.group(1)) / 10, 1)
    cm = re.search(r'([一二三四五六七八九十\d]+年?)以下有期徒刑', content)
    if cm:
        entry["criminal"] = f"有期徒刑 {cm.group(1)} 以下"
    elif '拘役' in content:
        entry["criminal"] = "拘役"
    for party in ["雇主", "事業單位", "工作者", "勞工", "製造者", "供應者", "設計者", "輸入者", "負責人"]:
        if party in content:
            entry["liable"].append(party)
    entry["repeated"] = bool(re.search(r'按次(?:連續)?處罰|得按次', content))
    return entry


# ── 適用對象資料表 ─────────────────────────────────────────────
APPLICABILITY_DATA = load_data("applicability")

# ── CNS / ISO / 國際標準對應 ──────────────────────────────────
CNS_ISO_MAP = load_data("cns_iso_map")


# ============================================================
# 新聞：RSS 抓取、HTML 備用、去重
# ============================================================

def normalize_title(title: str) -> str:
    return re.sub(r"[「」『』()（）\[\]【】\s　！!，,、。.？?：:；;—－\-~～]", "", title).strip()


def extract_date(text: str) -> str | None:
    m = DATE_PATTERN.search(text)
    if not m:
        return None
    y, mo, d = m.groups()
    try:
        return date(int(y), int(mo), int(d)).isoformat()
    except ValueError:
        return None


def parse_rss_date(pub_date: str) -> str | None:
    """將 RSS pubDate（RFC 822 格式）轉為 ISO 日期。"""
    if not pub_date:
        return None
    try:
        from email.utils import parsedate
        t = parsedate(pub_date.strip())
        if t:
            return date(t[0], t[1], t[2]).isoformat()
    except Exception:
        pass
    return extract_date(pub_date)


def fetch_rss_source(source: dict, debug: bool = False) -> list[dict]:
    """解析 RSS 2.0 / Atom feed，不需要 robots.txt 檢查（RSS 設計上供訂閱使用）。"""
    name, org, url = source["name"], source["org"], source["url"]
    print(f"處理 RSS 來源：{name}（{url}）")

    try:
        resp = http().get(url, timeout=15)
        resp.raise_for_status()
    except Exception as e:
        print(f"  請求失敗：{e}", file=sys.stderr)
        return []

    try:
        root = ET.fromstring(resp.content)
    except ET.ParseError as e:
        print(f"  RSS 解析失敗：{e}", file=sys.stderr)
        return []

    items = []
    # 偵測 Atom vs RSS：Atom 用 <entry>，RSS 用 <item>
    ns = {"atom": "http://www.w3.org/2005/Atom"}
    atom_entries = root.findall(".//atom:entry", ns) or root.findall(".//{http://www.w3.org/2005/Atom}entry")
    rss_items   = list(root.iter("item"))
    entries     = atom_entries if atom_entries else rss_items

    for entry in entries:
        is_atom = (entry.tag == "{http://www.w3.org/2005/Atom}entry" or
                   entry.tag == "entry")

        if is_atom:
            _ns = "http://www.w3.org/2005/Atom"
            def _af(tag):
                el = entry.find(f"{{{_ns}}}{tag}")
                return el if el is not None else entry.find(tag)

            title_el = _af("title")
            title = _text(title_el) if title_el is not None else ""
            link_el = _af("link")
            link = (link_el.get("href", "") if link_el is not None else "")
            date_raw = _text(_af("updated")) or _text(_af("published")) or ""
            description = _text(_af("summary")) or _text(_af("content")) or ""
            date_str = (date_raw[:10] if re.match(r"\d{4}-\d{2}-\d{2}", date_raw) else None) or extract_date(description) or extract_date(title)
        else:
            title = _text(entry.find("title"))
            link_el = entry.find("link")
            link = _text(link_el) if link_el is not None else ""
            if not link and link_el is not None:
                link = link_el.get("href", "")
            pub_date = _text(entry.find("pubDate"))
            description = _text(entry.find("description"))
            date_str = parse_rss_date(pub_date) or extract_date(description) or extract_date(title)

        if not title or not link:
            continue
        if not date_str:
            continue

        if debug:
            print(f"    {'Atom' if is_atom else 'RSS'} entry: {date_str}  {title[:50]}")

        items.append({"title": title.strip(), "link": link.strip(), "date": date_str,
                      "source": name, "org": org, "source_type": source.get("source_type", "news")})

    print(f"  RSS 解析出 {len(items)} 筆項目。")
    return items


def fetch_html_source(source: dict, debug: bool = False) -> list[dict]:
    """HTML 爬蟲備用方案（需先確認 robots.txt 允許）。"""
    name, org, url = source["name"], source["org"], source["url"]
    print(f"處理 HTML 來源：{name}（{url}）")

    rp = urllib.robotparser.RobotFileParser()
    parsed = urlparse(url)
    try:
        robots = http().get(f"{parsed.scheme}://{parsed.netloc}/robots.txt",
                              timeout=15)
        rp.parse(robots.text.splitlines() if robots.ok else [])
    except Exception as e:
        print(f"  無法讀取 robots.txt（{e}），保守起見視為不允許", file=sys.stderr)
        return []
    if not rp.can_fetch(USER_AGENT, url):
        print("  robots.txt 不允許存取，跳過此來源。")
        return []

    try:
        resp = http().get(url, timeout=15)
        resp.raise_for_status()
    except Exception as e:
        print(f"  請求失敗：{e}", file=sys.stderr)
        return []

    soup = BeautifulSoup(resp.text, "html.parser")
    if debug:
        print(f"  [debug] 回應長度：{len(resp.text)} 字元")

    items = []
    for a in soup.find_all("a", href=True):
        link_text = a.get_text(strip=True)
        if len(link_text) < 8 or link_text in ("回首頁", "網站導覽", "常見問答", "English"):
            continue
        date_str = None
        node = a
        for _ in range(6):
            node = node.find_next(string=True)
            if node is None:
                break
            found = extract_date(str(node))
            if found:
                date_str = found
                break
        if not date_str:
            continue
        items.append({"title": link_text, "link": urljoin(url, a["href"]), "date": date_str, "source": name, "org": org})

    if debug:
        print(f"  [debug] 抓到 {len(items)} 筆候選項目，前 5 筆：")
        for it in items[:5]:
            print(f"    - {it['date']}  {it['title'][:40]}")
    return items


def fetch_osha_list_source(source: dict, debug: bool = False) -> list[dict]:
    """勞動部／職安署網站列表頁（lpsimplelist）：每筆為 div.item_list2，含標題連結與「發布日期：YYYY-MM-DD」。"""
    name, org, url = source["name"], source["org"], source["url"]
    print(f"處理列表來源：{name}（{url}）")
    try:
        resp = http().get(url, timeout=15)
        resp.raise_for_status()
    except Exception as e:
        print(f"  請求失敗：{e}", file=sys.stderr)
        return []
    soup = BeautifulSoup(resp.text, "html.parser")
    items = []
    for block in soup.select("div.item_list2"):
        a = block.select_one(".item_title a[href], h3 a[href]")  # 職安署用 .item_title、勞動部用 h3
        m = re.search(r"發布日期：\s*(\S+)", block.get_text(" ", strip=True))
        date_str = extract_date(m.group(1)) if m else None
        if not a or not date_str:
            continue
        # 列表頁連結為 …/ID/post，改成原 RSS 的 …/ID/ 形式（兩者同頁），存檔與讀取狀態才接得上
        link = re.sub(r"/post$", "/", urljoin(url, a["href"]))
        items.append({"title": a.get_text(strip=True), "link": link, "date": date_str,
                      "source": name, "org": org, "source_type": source.get("source_type", "news")})
    if debug:
        print(f"  [debug] 抓到 {len(items)} 筆")
    return items


def fetch_source(source: dict, debug: bool = False) -> list[dict]:
    if source.get("type") == "rss":
        return fetch_rss_source(source, debug)
    if source.get("type") == "osha_list":
        return fetch_osha_list_source(source, debug)
    return fetch_html_source(source, debug)


def merge_news_archive(fresh: list[dict], today: date | None = None) -> list[dict]:
    """把本次抓到的動態併入存檔（以連結為鍵，新資料優先），只保留近 NEWS_ARCHIVE_DAYS 天。"""
    today = today or date.today()
    archive = _read_json(NEWS_ARCHIVE) if NEWS_ARCHIVE.exists() else {}
    items = archive.get("items", []) if isinstance(archive, dict) else []
    by_link = {it["link"]: it for it in items if it.get("link")}
    for it in fresh:
        if it.get("link"):
            by_link[it["link"]] = it
    cutoff = (today - timedelta(days=NEWS_ARCHIVE_DAYS)).isoformat()
    kept = [it for it in by_link.values() if (it.get("date") or "") >= cutoff]
    NEWS_ARCHIVE.write_text(json.dumps({"updated": today.isoformat(), "items": kept}, ensure_ascii=False,
                                       separators=(",", ":")), encoding="utf-8")
    print(f"動態存檔：{len(kept)} 則（本次抓到 {len(fresh)} 則）。")
    return kept


def dedupe_and_filter_news(all_items: list[dict]) -> list[dict]:
    seen = {}
    for item in all_items:
        # 職災案例整個來源都是職安內容，標題常沒有關鍵字（如「從事屋頂作業發生墜落災害」）
        if item.get("source_type") != "case" and not any(k in item["title"] for k in OSH_KEYWORDS):
            continue
        key = (normalize_title(item["title"]), item["date"])
        if key not in seen:
            seen[key] = {**item, "also_in": []}
        elif item["source"] not in seen[key]["also_in"] and item["source"] != seen[key]["source"]:
            seen[key]["also_in"].append(item["source"])
    results = list(seen.values())
    # 活動訊息的日期常是未來的活動日，排序時視同今天，避免一直佔住最上面
    today = date.today().isoformat()
    results.sort(key=lambda x: min(x["date"], today), reverse=True)
    return results


# ============================================================
# 法規：XML 解析、ROC 日期轉換、與靜態清單合併
# ============================================================

def _text(el) -> str:
    return (el.text or "").strip() if el is not None else ""


def _parse_latest_revision(history_text: str) -> dict:
    """從沿革內容解析最後一筆修正的變動項目（修正/增訂/刪除條文）。
    注意：沿革日期為中文數字，不解析，日期由 最新異動日期_roc 欄位提供。
    """
    if not history_text:
        return {}
    # 依序號分割各次修正（序號為阿拉伯數字）
    entries = re.split(r'(?=\d+\.中華民國)', history_text.strip())
    entries = [e.strip() for e in entries if e.strip()]
    if not entries:
        return {}
    last = re.sub(r'\s+', ' ', entries[-1])  # 壓縮空白

    def _arts(pattern: str) -> list[str]:
        m = re.search(pattern, last)
        if not m:
            return []
        raw = m.group(1)
        parts = re.split(r'[、，,\s]+', raw.strip())
        result = []
        for p in parts:
            p = p.strip()
            if not p:
                continue
            # 處理範圍如 12～15
            if '～' in p or '~' in p:
                sides = re.split(r'[～~]', p)
                result.extend(s.strip() for s in sides if s.strip())
            else:
                result.append(p)
        return [x for x in result if re.match(r'^\d[\d\-]*$', x)]

    is_full = bool(re.search(r'(?:修正|訂定)發布(?:名稱及)?全文\s*\d+\s*條', last))
    modified = [] if is_full else _arts(r'修正(?:發布|公告)?(?:名稱及)?第\s*([\d\-~～、，,\s]+?)\s*條')
    added    = _arts(r'增訂(?:發布|公告)?(?:第\s*)?([\d\-~～、，,\s]+?)\s*條')
    deleted  = _arts(r'刪除第\s*([\d\-~～、，,\s]+?)\s*條')

    if not (is_full or modified or added or deleted):
        return {}

    return {
        "is_full": is_full,
        "modified": modified,
        "added": added,
        "deleted": deleted,
    }


def roc_to_iso(roc_str: str) -> str | None:
    digits = re.sub(r"\D", "", roc_str or "")
    if len(digits) == 8:
        # 西元年 YYYYMMDD（XML 公開資料格式）
        y, m, d = int(digits[:4]), int(digits[4:6]), int(digits[6:8])
    elif len(digits) == 7:
        y, m, d = int(digits[:3]) + 1911, int(digits[3:5]), int(digits[5:7])
    elif len(digits) == 6:
        y, m, d = int(digits[:2]) + 1911, int(digits[2:4]), int(digits[4:6])
    else:
        return None
    try:
        return date(y, m, d).isoformat()
    except ValueError:
        return None


def _download_law_xml(url: str, dest: Path) -> bool:
    """從全國法規資料庫下載 XML（ZIP 格式），解壓後存至 dest。"""
    import zipfile, io
    print(f"下載法規 XML：{url}")
    try:
        resp = http().get(url, timeout=30)
        resp.raise_for_status()
    except Exception as e:
        print(f"  下載失敗：{e}", file=sys.stderr)
        return False

    content_type = resp.headers.get("Content-Type", "")
    raw = resp.content

    if b"PK\x03\x04" in raw[:4] or "zip" in content_type.lower():
        try:
            with zipfile.ZipFile(io.BytesIO(raw)) as zf:
                xml_name = next((n for n in zf.namelist() if n.lower().endswith(".xml")), None)
                if not xml_name:
                    print("  ZIP 內無 XML 檔案。", file=sys.stderr)
                    return False
                dest.write_bytes(zf.read(xml_name))
                print(f"  解壓縮 {xml_name} → {dest}")
        except Exception as e:
            print(f"  ZIP 解壓縮失敗：{e}", file=sys.stderr)
            return False
    else:
        dest.write_bytes(raw)
        print(f"  已儲存 XML → {dest}")

    return True


def parse_law_xml(xml_path: Path) -> list[dict]:
    try:
        tree = ET.parse(xml_path)
    except ET.ParseError as e:
        print(f"XML 解析失敗：{e}", file=sys.stderr)
        return []

    root = tree.getroot()
    records = []
    fetched_at = date.today().isoformat()
    today_str = date.today().strftime("%Y%m%d")

    for law in root.iter("法規"):
        name = _text(law.find("法規名稱"))
        law_type = _text(law.find("法規類別"))
        law_url = _text(law.find("法規網址"))
        if not name or any(k in law_type for k in EXCLUDE_STATUS_KEYWORDS):
            continue
        if not in_osh_scope(name, law_type):
            continue

        # 主管機關：XML 無此欄位，由法規類別推得
        authority = authority_from_category(law_type)

        # 效力狀態：廢止註記 + 生效日期
        abolish_note = _text(law.find("廢止註記"))
        eff_date_roc = _text(law.find("生效日期"))
        status = "現行"
        if abolish_note:
            status = "廢止"
        elif eff_date_roc:
            # 使用 roc_to_iso() 統一處理 7 碼 ROC 與 8 碼西元格式
            eff_iso = roc_to_iso(eff_date_roc)
            if eff_iso and eff_iso > date.today().isoformat():
                status = "未生效"

        # 條文全部（按章節順序迭代，保留 編章節 結構）
        law_content = law.find("法規內容")
        articles = []
        deleted_arts = []
        scope_parts = []
        penalty_articles = []
        article_previews = {}
        _all_content: dict[str, str] = {}  # art_no → 完整條文（用於 search_text + cross_refs）
        chapters = []
        _cur_chap = None
        _cur_chap_arts: list[str] = []

        for node in (list(law_content) if law_content is not None else []):
            if node.tag == "編章節":
                if _cur_chap is not None and _cur_chap_arts:
                    chapters.append({"title": _cur_chap, "articles": _cur_chap_arts})
                _cur_chap = _text(node).strip()
                _cur_chap_arts = []
            elif node.tag == "條文":
                raw_no = _text(node.find("條號"))
                art_no = raw_no.replace("第", "").replace("條", "").strip()
                if not art_no:
                    continue
                content = _text(node.find("條文內容"))

                # 已刪除條文單獨記錄
                if content and content.strip() in ("（刪除）", "(刪除)"):
                    deleted_arts.append(art_no)
                    continue

                articles.append(art_no)
                if content:
                    article_previews[art_no] = content[:200]  # 擴充至 200 字供 Drawer 顯示
                    _all_content[art_no] = content
                if _cur_chap is not None:
                    _cur_chap_arts.append(art_no)

                # 適用範圍：前 3 條
                try:
                    if int(art_no) <= 3 and content:
                        scope_parts.append(f"第{art_no}條　{content[:200]}")
                except ValueError:
                    pass

                # 罰則條文（結構化解析）
                if content and ("罰鍰" in content or ("罰" in content and ("萬元" in content or "千元" in content))):
                    penalty_articles.append(_parse_penalty_detail(art_no, content))

        # 收尾最後一章
        if _cur_chap is not None and _cur_chap_arts:
            chapters.append({"title": _cur_chap, "articles": _cur_chap_arts})

        # 全文搜尋索引（③ 前端 client-side 搜尋用，max 3000 字）
        _st_parts, _st_total = [], 0
        for _no, _c in _all_content.items():
            chunk = f"第{_no}條 {_c} "
            if _st_total + len(chunk) > 3000:
                break
            _st_parts.append(chunk)
            _st_total += len(chunk)
        search_text = "".join(_st_parts)

        # 法規交叉引用（⑤ 解析條文中「依/準用/適用 + 法規名 + 第X條」的引用）
        # 法規交叉引用（⑤）- 支援阿拉伯數字與中文數字條號
        _cross_pat = re.compile(
            r'(?:依據?|準用|適用|按照?|依照?)\s*'
            r'([^\s，。、「」()（）\d第條據]{3,25}(?:法|條例|辦法|準則|規則|規程|標準))'
            r'(?:[^\n第]{0,6}?)'
            r'第\s*([\d一二三四五六七八九十百千]+(?:之\d+|-\d+)?)\s*條'
        )
        cross_refs: dict[str, list[str]] = {}
        for _art_no, _content in _all_content.items():
            for m in _cross_pat.finditer(_content):
                ref_law = m.group(1).strip()
                ref_art  = m.group(2).strip()
                if ref_law == name or name in ref_law or len(ref_law) < 4:
                    continue
                if ref_law[:2] in ('本法', '本條', '本辦', '本規', '本準', '依本', '於依', '其他'):
                    continue
                if ref_law not in cross_refs:
                    cross_refs[ref_law] = []
                if ref_art not in cross_refs[ref_law]:
                    cross_refs[ref_law].append(ref_art)

        # 是否含附表
        full_text = " ".join(_all_content.values())
        has_table = "附表" in full_text or "附件" in full_text

        # pcode
        pcode_m = re.search(r"pcode=(\w+)", law_url)
        pcode = pcode_m.group(1) if pcode_m else ""

        records.append({
            "name": name,
            "法規性質": _text(law.find("法規性質")),
            "法規類別": law_type,
            "最新異動日期_roc": _text(law.find("最新異動日期")),
            "生效日期_roc": eff_date_roc,
            "沿革摘要": _text(law.find("沿革內容"))[:400],
            "英文法規名稱": _text(law.find("英文法規名稱")),
            "法規網址": law_url,
            "pcode": pcode,
            "authority": authority,
            "status": status,
            "scope": "\n".join(scope_parts),
            "penalty_articles": penalty_articles,
            "articles": articles,
            "deleted_articles": deleted_arts,
            "chapters": chapters,
            "article_previews": article_previews,
            "search_text": search_text,
            "cross_refs": cross_refs,
            "latest_revision": _parse_latest_revision(_text(law.find("沿革內容"))),
            "history_dates": _parse_history_dates(_text(law.find("沿革內容"))),
            "has_table": has_table,
            "資料擷取日期": fetched_at,
            "_full": _all_content,
        })
    return records


# ============================================================
# 條文新舊對照（前版取自全國法規資料庫「歷史法規」頁）
# ============================================================

LAW_DIFF_CACHE = Path("osh_law_diffs.json")
_OLDVER_URL = "https://law.moj.gov.tw/LawClass/LawOldVer.aspx?pcode={pcode}"
_OLDVER_ART = re.compile(
    r'<div class="col-no">\s*第\s*([\d\-]+)\s*條\s*</div>\s*<div class="col-data[^"]*">(.*?)</div>', re.S)


def _norm_article(text: str) -> str:
    # 原文為固定寬度折行，去除中文間的折行空白；款、目前換行以利閱讀
    t = re.sub(r"\s+", " ", text or "").strip()
    t = re.sub(r" (?=[^\x00-\x7f])|(?<=[^\x00-\x7f]) ", "", t)
    return re.sub(r"(?<=[。：；])(?=(?:[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）))", "\n", t)


def _art_sort_key(no: str) -> tuple:
    return tuple(int(p) if p.isdigit() else 0 for p in no.split("-"))


def _fetch_prev_version(pcode: str, lnndate: str = "") -> tuple[str, dict[str, str]] | None:
    """lnndate 為空 → 現行版的前一版；給 YYYYMMDD → 該公布日的版本。"""
    import html as _html
    url = _OLDVER_URL.format(pcode=pcode) + (f"&lnndate={lnndate}&lser=001" if lnndate else "")
    try:
        resp = http().get(url, timeout=60)
        resp.raise_for_status()
    except Exception as e:
        print(f"  前版條文下載失敗（{pcode} {lnndate}）：{e}", file=sys.stderr)
        return None
    page = resp.text
    m = re.search(r"修正日期[^<]*</th>\s*<td[^>]*>(.*?)</td>", page, re.S)
    ver = re.sub(r"<[^>]+>|\s+", "", m.group(1)) if m else ""
    arts = {}
    for no, body in _OLDVER_ART.findall(page):
        text = _norm_article(_html.unescape(re.sub(r"<[^>]+>", "", body)))
        if text not in ("（刪除）", "(刪除)"):
            arts[no] = text
    if arts:
        return ver, arts
    if "參數資料有誤" in page:
        return "", {}  # 資料庫無此法規的歷史版本
    return None


def _diff_segments(old: str, new: str) -> list[list[str]]:
    """逐字比對，回傳 [["=",相同] / ["-",刪除] / ["+",新增]]；夾在變動間 ≤2 字的相同片段併入變動，避免碎裂。"""
    import difflib
    sm = difflib.SequenceMatcher(None, old, new, autojunk=False)
    raw = []
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op == "equal":
            raw.append(["=", old[i1:i2]])
            continue
        if i2 > i1:
            raw.append(["-", old[i1:i2]])
        if j2 > j1:
            raw.append(["+", new[j1:j2]])
    out: list[list[str]] = []
    for i, (op, txt) in enumerate(raw):
        if op == "=" and len(txt) <= 2 and 0 < i < len(raw) - 1:
            op = "~"
        if op == "=":
            out.append([op, txt])
            continue
        if not out or out[-1][0] == "=":
            out += [["-", ""], ["+", ""]]
        if op in "-~":
            out[-2][1] += txt
        if op in "+~":
            out[-1][1] += txt
    return [s for s in out if s[1]]


def _compute_changes(old: dict[str, str], new: dict[str, str]) -> list[dict]:
    """old/new：條號 → 已正規化條文。"""
    changes = []
    for no, text in new.items():
        if no not in old:
            changes.append({"no": no, "type": "add", "segs": [["+", text]]})
        elif old[no] != text:
            changes.append({"no": no, "type": "mod", "segs": _diff_segments(old[no], text)})
    for no, text in old.items():
        if no not in new:
            changes.append({"no": no, "type": "del", "segs": [["-", text]]})
    changes.sort(key=lambda c: _art_sort_key(c["no"]))
    return changes


def _zh_to_int(s: str) -> int:
    digits = {"零": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
    total = cur = 0
    for ch in s:
        if ch in digits:
            cur = digits[ch]
        elif ch == "百":
            total += (cur or 1) * 100; cur = 0
        elif ch == "十":
            total += (cur or 1) * 10; cur = 0
    return total + cur


def _parse_history_dates(history_text: str) -> list[str]:
    """沿革每一筆（以「N.中華民國」起頭）的第一個日期 → 升冪 ISO 日期（即各版本公布日）。"""
    out = set()
    pat = re.compile(r"中華民國([零一二三四五六七八九十百]+)年([零一二三四五六七八九十]+)月([零一二三四五六七八九十]+)日")
    for entry in re.split(r"(?=\d+\.中華民國)", history_text or ""):
        m = pat.search(entry[:60])
        if not m or not re.match(r"\d+\.", entry):
            continue
        y, mo, d = (_zh_to_int(g) for g in m.groups())
        try:
            out.add(date(y + 1911, mo, d).isoformat())
        except ValueError:
            pass
    return sorted(out)


def _roc_label(rev: str) -> str:
    iso = roc_to_iso(rev)
    if not iso:
        return ""
    y, m, d = (int(x) for x in iso.split("-"))
    return f"民國{y - 1911}年{m:02d}月{d:02d}日"


def _read_json(path: Path) -> dict:
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


LAW_SNAP_CACHE = Path("osh_law_snapshots.json")


def load_law_diffs() -> dict:
    return _read_json(LAW_DIFF_CACHE)


def update_law_diffs(xml_records: list[dict]) -> dict:
    """對最新異動日期有變的法規下載前版條文並與現行條文比對；未變者沿用快取。
    資料庫沒有前版的法規，改存目前條文快照，下次修正時與快照比對。"""
    from concurrent.futures import ThreadPoolExecutor
    cache = load_law_diffs()
    snaps = _read_json(LAW_SNAP_CACHE)
    today = date.today()
    result: dict = {}
    todo: list[dict] = []
    for r in xml_records:
        name, rev = r["name"], r.get("最新異動日期_roc", "")
        ent = cache.get(name)
        if ent and ent.get("rev") == rev:
            # 剛修正時歷史頁可能尚未更新而比對不出差異：90 天內每天重試
            iso = roc_to_iso(rev)
            recheck = (not ent.get("changes") and ent.get("checked") != today.isoformat()
                       and iso and (today - date.fromisoformat(iso)).days <= 90)
            if not recheck:
                result[name] = ent
                continue
        if r.get("pcode") and r.get("_full") is not None and r.get("status") != "廢止":
            todo.append(r)

    # 法務部歷史頁回應約 20 秒，限 4 條並行以免對官方網站造成負擔
    with ThreadPoolExecutor(max_workers=4) as pool:
        prevs = list(pool.map(lambda r: _fetch_prev_version(r["pcode"]), todo))

    for r, prev in zip(todo, prevs):
        name, rev, full = r["name"], r.get("最新異動日期_roc", ""), r["_full"]
        ent = cache.get(name)
        if prev is None:
            if ent and ent.get("rev") == rev:
                result[name] = ent
            continue
        ver, old = prev
        new = {no: _norm_article(t) for no, t in full.items()}
        if not old:
            snap = snaps.get(name)
            if snap and snap.get("arts") and snap.get("rev") != rev:
                result[name] = {"rev": rev, "prev_ver": _roc_label(snap["rev"]), "checked": today.isoformat(),
                                "changes": _compute_changes(snap["arts"], new)}
            else:
                result[name] = {"rev": rev, "prev_ver": "", "checked": today.isoformat(), "changes": []}
            snaps[name] = {"rev": rev, "arts": new}
            continue
        result[name] = {"rev": rev, "prev_ver": ver, "checked": today.isoformat(),
                        "changes": _compute_changes(old, new)}

    # 資料庫無前版且尚無快照者：以目前條文建立快照，作為日後修正的比對基準
    by_name = {r["name"]: r for r in xml_records}
    for name, ent in result.items():
        r = by_name.get(name)
        if r and r.get("_full") and not ent.get("prev_ver") and not ent.get("changes") and name not in snaps:
            snaps[name] = {"rev": r.get("最新異動日期_roc", ""), "arts": {no: _norm_article(t) for no, t in r["_full"].items()}}
    LAW_SNAP_CACHE.write_text(json.dumps(snaps, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    LAW_DIFF_CACHE.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    failed = sum(1 for p in prevs if p is None)
    if any(p == ("", {}) for p in prevs):
        print(f"  其中 {sum(1 for p in prevs if p == ('', {}))} 部於資料庫無歷史版本，已記錄不再重抓。")
    print(f"條文對照：{len(result)} 部法規（本次下載前版 {len(todo)} 部，失敗 {failed} 部），"
          f"{LAW_DIFF_CACHE.stat().st_size // 1024} KB。")
    return result


def _build_law_history(r: dict, hist_dir: Path) -> int:
    """下載各歷史版本並逐版比對（不含最近一次修正，該次已內嵌於頁面），寫入 history/<pcode>.json。"""
    dates = r["history_dates"]
    texts: dict[str, dict[str, str]] = {}
    for d in dates[:-1]:
        v = _fetch_prev_version(r["pcode"], d.replace("-", ""))
        if v and v[1]:
            texts[d] = v[1]
    steps = []
    for i in range(len(dates) - 2, 0, -1):  # 新 → 舊
        a, b = dates[i - 1], dates[i]
        if a in texts and b in texts:
            steps.append({"from": a, "to": b, "changes": _compute_changes(texts[a], texts[b])})
    (hist_dir / f"{r['pcode']}.json").write_text(
        json.dumps({"name": r["name"], "dates": dates, "steps": steps}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8")
    return len(steps)


def update_law_history(xml_records: list[dict], hist_dir: Path, budget: int = 80) -> None:
    """為修正過 2 次以上的法規建立更早版本的比對檔；沿革日期有變才重建，單次下載量以 budget 為限，未完成者次日接續。"""
    from concurrent.futures import ThreadPoolExecutor
    hist_dir.mkdir(parents=True, exist_ok=True)
    todo = []
    for r in xml_records:
        dates = r.get("history_dates") or []
        if len(dates) < 3 or not r.get("pcode") or r.get("status") == "廢止":
            continue
        if _read_json(hist_dir / f"{r['pcode']}.json").get("dates") == dates:
            continue
        todo.append(r)
    sel, used = [], 0
    for r in todo:
        n = len(r["history_dates"]) - 1
        if sel and used + n > budget:
            break
        sel.append(r)
        used += n
    with ThreadPoolExecutor(max_workers=4) as pool:
        counts = list(pool.map(lambda r: _build_law_history(r, hist_dir), sel))
    print(f"歷史版本比對：本次建立 {len(sel)} 部（{sum(counts)} 次修正比對，下載 {used} 個版本），尚餘 {len(todo) - len(sel)} 部待建。")


def load_history_counts(hist_dir: Path) -> dict:
    out = {}
    if hist_dir.exists():
        for f in hist_dir.glob("*.json"):
            d = _read_json(f)
            if d.get("name") and d.get("steps"):
                out[d["name"]] = len(d["steps"])
    return out


def write_fulltext(records: list[dict], path: Path) -> None:
    """全部法規的條文全文（條號 → 內容），供網頁搜尋時才載入；頁面內嵌的 search_text 只有前 3000 字。"""
    data = {r["name"]: r["_full"] for r in records if r.get("_full")}
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"全文索引：{len(data)} 部法規，{path.stat().st_size // 1024} KB。")


# ============================================================
# 修法預告草案（公共政策網路參與平台，眾開講）
# ============================================================

DRAFT_CACHE = Path("osh_drafts.json")
DRAFT_KEYWORDS = [
    "職業安全衛生", "職業災害", "職業病", "勞工健康", "母性健康", "勞動檢查", "危險性機械", "危險性工作場所",
    "職場霸凌", "危害性化學品", "營造安全衛生", "作業環境監測", "工程安全", "缺氧症", "特定化學物質",
    "勞工安全衛生", "高壓氣體勞工", "鍋爐及壓力容器", "起重升降機具", "勞動部職業安全衛生署",
]
# 公共政策網路參與平臺（2026 年改版：舊 GET /policies/search 已失效，改為 POST JSON 查詢）
DRAFT_SOURCE = {
    "endpoint": "https://join.gov.tw/policies/v2/data/list",
    "detail_url": "https://join.gov.tw/policies/detail/{uid}",
    "search_types": ["nonfinish", "history"],   # 進行中、已結束
    "page_size": 50,
    "max_pages": 4,
    "notify_recent_days": 14,   # 補抓到的舊草案：預告期已過且公告超過此天數者只入庫、不寄通知
}

# 稽查重點：依職安署公開的「事業單位違反職業安全衛生法令資料」（職安法第 49 條公布之處分案）統計
INSPECTION_CACHE = Path("osh_inspection_stats.json")
INSPECTION_SOURCE = {
    "csv_url": "https://apiservice.mol.gov.tw/OdService/download/A17000000J-030466-h0a",
    "dataset_url": "https://data.gov.tw/dataset/155978",
    "source_name": "職安署「事業單位違反職業安全衛生法令資料」",
    "year": "auto",             # auto＝前一個完整年度（依處分日期）；也可指定西元年
    "refresh_days": 30,         # 統計快取超過幾天才重新下載（檔案約 35 MB，只在本機排程下載）
    "top_laws": 10,             # 列為稽查重點的法規數
    "top_articles": 6,          # 每部法規列出的最常被處分條文數
    "top_violations": 3,        # 每部法規列出的常見缺失數（取處分書原文中最常見的寫法）
    "violation_max_chars": 70,  # 常見缺失文字最長字數
    "violation_min_cases": 2,   # 同一寫法至少出現幾案才列為常見缺失
    "basis_laws": ["職業安全衛生法"],   # 與其他法規同時引用時只是處罰依據（如第 6 條），不計入該法
    "law_aliases": {"職安法": "職業安全衛生法", "設施規則": "職業安全衛生設施規則", "營造標準": "營造安全衛生設施標準",
                    "職業安全設施規則": "職業安全衛生設施規則", "營造安全衛生標準": "營造安全衛生設施標準"},
}

# ── 規則類參數改由設定檔調整：上方常數是程式預設值，osh_config.json 有同名欄位時以設定檔為準
CONFIG_RULES = {   # 設定檔欄位 → 程式常數
    "osh_keywords": "OSH_KEYWORDS",
    "exclude_status_keywords": "EXCLUDE_STATUS_KEYWORDS",
    "osh_core_law_categories": "OSH_CORE_LAW_CATEGORIES",
    "osh_edge_law_categories": "OSH_EDGE_LAW_CATEGORIES",
    "categories": "CATEGORIES",
    "category_rules": "CATEGORY_RULES",
    "case_hazards": "CASE_HAZARDS",
    "news_sources": "SOURCES",
    "news_archive_days": "NEWS_ARCHIVE_DAYS",
    "new_law_notify_days": "NEW_LAW_NOTIFY_DAYS",
    "law_xml_urls": "LAW_XML_URLS",
    "draft_keywords": "DRAFT_KEYWORDS",
    "draft_source": "DRAFT_SOURCE",
    "tls_mode": "TLS_MODE",
    "inspection_stats": "INSPECTION_SOURCE",
}
_CODE_DEFAULTS = {k: json.loads(json.dumps(globals()[n])) for k, n in CONFIG_RULES.items()}


def apply_config(cfg: dict) -> None:
    """把設定檔的規則類參數套用到程式常數；設定檔沒有的欄位維持程式預設值。"""
    for key, name in CONFIG_RULES.items():
        default = json.loads(json.dumps(_CODE_DEFAULTS[key]))
        val = cfg.get(key, default)
        # 物件型設定逐欄合併：設定檔缺少的新欄位用預設值補上，不影響使用者已改的欄位
        globals()[name] = {**default, **val} if isinstance(default, dict) and isinstance(val, dict) else val


apply_config(load_config())


def _fetch_join_drafts() -> list[dict] | None:
    """以關鍵字查詢平臺（進行中＋已結束），取回標題含「預告／草案」且與職安相關者；全部請求失敗時回傳 None。"""
    from datetime import timedelta, timezone
    tw = timezone(timedelta(hours=8))
    to_iso = lambda ms: datetime.fromtimestamp(ms / 1000, tw).date().isoformat() if ms else ""
    src = DRAFT_SOURCE
    found: dict[str, dict] = {}
    any_ok = False
    for kw in DRAFT_KEYWORDS:
        for search_type in src["search_types"]:
            for page in range(1, int(src["max_pages"]) + 1):
                body = {"page": page, "size": int(src["page_size"]), "keyword": kw, "organization": "", "period": "all",
                        "searchType": search_type, "year": "", "searchScope": "", "onlyDataTypeBasic": False,
                        "queryMode": "", "enablePeriod": True}
                try:
                    resp = http().post(f"{src['endpoint']}?page={page}&size={int(src['page_size'])}&sort=publishDate,desc",
                                         json=body, timeout=30)
                    resp.raise_for_status()
                    data = resp.json()
                    if data.get("success") is False:
                        raise ValueError(data.get("result"))
                except Exception as e:
                    print(f"  預告草案查詢失敗（{kw}／{search_type} 第{page}頁）：{e}", file=sys.stderr)
                    break
                any_ok = True
                for it in data.get("result") or []:
                    title = it.get("policyTitle") or ""
                    if not re.search(r"預告|草案", title) or not it.get("policyUid"):
                        continue
                    org = " ".join(filter(None, [it.get("pubGovName"), it.get("undertakeGov"), it.get("masterOrganizationName")]))
                    if not (any(k in title for k in OSH_KEYWORDS) or "職業安全衛生署" in org):
                        continue
                    found[it["policyUid"]] = {
                        "uid": it["policyUid"],
                        "title": title.strip(),
                        "publish": to_iso(it.get("publishDate")),
                        "offline": to_iso(it.get("offlineDate")),
                        "org": it.get("pubGovName") or it.get("masterOrganizationName") or "",
                        "url": src["detail_url"].format(uid=it["policyUid"]),
                    }
                if page >= int(data.get("totalPages") or 1):
                    break
    return list(found.values()) if any_ok else None


def update_drafts() -> tuple[list[dict], list[dict]]:
    """更新草案快取；回傳（全部草案，本次新出現者）。首次建立快取時不視為「新」，避免一次寄出全部歷史資料。"""
    cache = _read_json(DRAFT_CACHE).get("items", {})
    first_run = not DRAFT_CACHE.exists()
    fresh = _fetch_join_drafts()
    new: list[dict] = []
    record_health("drafts", "公共政策網路參與平臺預告", "drafts", fresh is not None, len(fresh or []),
                  "" if fresh is not None else "平臺查詢全部失敗")
    if fresh is None:
        print("  預告草案：平台無法連線，沿用快取。", file=sys.stderr)
    else:
        today = date.today().isoformat()
        recent = (date.today() - timedelta(days=int(DRAFT_SOURCE["notify_recent_days"]))).isoformat()
        late = 0
        for it in fresh:
            if it["uid"] not in cache and not first_run:
                # 來源中斷期間漏掉、如今預告期已過的舊草案：只入庫，不當成新預告通知
                if (it.get("offline") or "") >= today or (it.get("publish") or "") >= recent:
                    new.append(it)
                else:
                    late += 1
            cache[it["uid"]] = it
        if late:
            print(f"  預告草案：補入 {late} 筆過去漏抓、預告期已過的草案（不寄通知）。")
        DRAFT_CACHE.write_text(json.dumps({"items": cache}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"預告草案：共 {len(cache)} 筆（本次新增 {len(new)} 筆）。")
    items = sorted(cache.values(), key=lambda x: x.get("publish", ""), reverse=True)
    return items, sorted(new, key=lambda x: x.get("publish", ""), reverse=True)


def _cacheable(records: list[dict]) -> list[dict]:
    return [{k: v for k, v in r.items() if k != "_full"} for r in records]


def in_osh_scope(name: str, law_type: str) -> bool:
    """是否收錄：核心目整目收；周邊目要名稱命中關鍵字；舊快取沒有法規類別時退回只看名稱。"""
    if not law_type:
        return any(k in name for k in OSH_KEYWORDS)
    if any(c in law_type for c in OSH_CORE_LAW_CATEGORIES):
        return True
    if any(c in law_type for c in OSH_EDGE_LAW_CATEGORIES):
        return any(k in name for k in OSH_KEYWORDS)
    return False


def authority_from_category(law_type: str) -> str:
    """「行政＞勞動部＞職業安全衛生目」→ 勞動部職業安全衛生署；其餘取部會名稱。"""
    if "職業安全衛生目" in law_type:
        return _OSHA
    parts = law_type.split("＞")
    return parts[1] if len(parts) > 1 else ""


def classify_hazard(title: str) -> str:
    for h in CASE_HAZARDS:
        if any(w in title for w in h["words"]):
            return h["type"]
    return "其他"


def guess_category(name: str) -> str:
    for cat, words in CATEGORY_RULES:
        if any(w in name for w in words):
            return cat
    return "其他"


# ============================================================
# 資料來源監控：記錄每個來源的最後嘗試／成功時間，依設定天數判斷綠／黃／紅燈
# ============================================================
HEALTH_FILE = Path("osh_source_health.json")
HEALTH_KIND_LABEL = {"news": "新聞", "drafts": "預告草案", "law_xml": "法規資料庫", "attachments": "附表檢查",
                     "inspection": "稽查統計"}
_health: dict | None = None


def _now_tw() -> str:
    from datetime import timezone
    return datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d %H:%M")


def record_health(key: str, name: str, kind: str, ok: bool, count: int = 0, error: str = "") -> None:
    """記一筆來源抓取結果；成功時更新最後成功時間，失敗時保留上次成功時間。"""
    global _health
    if _health is None:
        _health = _read_json(HEALTH_FILE) or {}
    e = _health.setdefault(key, {})
    e.update({"name": name, "kind": kind, "last_try": _now_tw(), "last_try_ok": bool(ok), "count": int(count), "error": (error or "")[:200]})
    if ok:
        e["last_ok"] = e["last_try"]
        e["alerted"] = False


def save_health() -> None:
    if _health is not None:
        HEALTH_FILE.write_text(json.dumps(_health, ensure_ascii=False, indent=1), encoding="utf-8")


def health_status(config: dict) -> list[dict]:
    """每個來源一筆：status＝ok（綠）／warn（黃：最近失敗但仍在天數內）／fail（紅：超過天數沒成功）。"""
    data = _health if _health is not None else (_read_json(HEALTH_FILE) or {})
    stale = {**DEFAULT_CONFIG["health_stale_days"], **(config.get("health_stale_days") or {})}
    now = datetime.strptime(_now_tw(), "%Y-%m-%d %H:%M")
    out = []
    for key, e in data.items():
        days = stale.get(e.get("kind"), 7)
        last_ok = e.get("last_ok")
        age = (now - datetime.strptime(last_ok, "%Y-%m-%d %H:%M")).total_seconds() / 86400 if last_ok else None
        status = "fail" if age is None or age > days else ("ok" if e.get("last_try_ok") else "warn")
        out.append({**e, "key": key, "status": status, "stale_days": days,
                    "kind_label": HEALTH_KIND_LABEL.get(e.get("kind"), e.get("kind"))})
    order = {"fail": 0, "warn": 1, "ok": 2}
    return sorted(out, key=lambda x: (order[x["status"]], x.get("kind", ""), x.get("name", "")))


# ── 稽查重點統計 ─────────────────────────────────────────────
# 「違法法規法條」寫法如「營造安全衛生設施標準第19條第1項暨職業安全衛生法第6條第1項」：
# 逐一抓出「法規名稱＋第N條」；名稱空白或寫「同規則／同標準」時沿用前一部法規
_CITE = re.compile(r"([^第]*?)第\s*([0-9０-９]+(?:\s*[之\-－]\s*[0-9０-９]+)?)\s*條(?:\s*之\s*([0-9０-９]+))?")   # 也接受「第128條之1」
_CITE_LEAD = re.compile(r"^(?:[0-9０-９]+|[項款目條]|[暨及與和、，,；;\s]|依)+")
_FULLWIDTH = str.maketrans("０１２３４５６７８９－", "0123456789-")


def _norm_cite_law(raw: str, prev: str, names: set, aliases: dict) -> str:
    """處分書的法規名稱 → 法規總覽的正式名稱（簡稱、截斷、同規則）；對不到時回傳原名。"""
    import difflib
    n = _CITE_LEAD.sub("", raw).strip()
    if not n or n.startswith("同") or re.search(r"同(?:法|規則|標準|辦法|細則|準則)$", n):
        return prev
    n = aliases.get(n, n)
    if n in names:
        return n
    pre = [x for x in names if x.startswith(n)]
    if len(pre) == 1:
        return pre[0]
    close = difflib.get_close_matches(n, names, n=1, cutoff=0.85)
    return close[0] if close else n


def _norm_cite_art(s: str, sub: str | None = None) -> str:
    """條號統一成法規總覽的寫法：「11之1」「11－1」「第11條之1」→「11-1」，去掉前導 0。"""
    s = re.sub(r"\s*[之-]\s*", "-", s.translate(_FULLWIDTH).replace(" ", ""))
    if sub:
        s += "-" + sub.translate(_FULLWIDTH)
    return "-".join(p.lstrip("0") or "0" for p in s.split("-"))


def compute_inspection_stats(rows, names: set, src: dict, year: int) -> dict:
    """依處分日期年度統計：每部法規被處分的案件數、最常被處分的條文、處分書最常見的缺失寫法。"""
    import collections
    aliases, basis = src.get("law_aliases") or {}, set(src.get("basis_laws") or [])
    law_cases, art_cases = collections.Counter(), collections.defaultdict(collections.Counter)
    descs = collections.defaultdict(collections.Counter)
    total = 0
    for r in rows:
        if not str(r.get("處分日期", "")).startswith(str(year)):
            continue
        total += 1
        pairs, prev = [], ""
        for m in _CITE.finditer(r.get("違法法規法條", "")):
            prev = _norm_cite_law(m.group(1), prev, names, aliases)
            if prev:
                pairs.append((prev, _norm_cite_art(m.group(2), m.group(3))))
        if any(law not in basis for law, _ in pairs):   # 同時引用具體法規時，職安法條文只是處罰依據
            pairs = [p for p in pairs if p[0] not in basis]
        pairs = set(pairs)
        for law in {law for law, _ in pairs}:
            law_cases[law] += 1
        for law, art in pairs:
            art_cases[law][art] += 1
        if len(pairs) == 1:   # 只引用一條的案件，缺失描述才對得上該條
            desc = re.sub(r"\s+", "", r.get("違反法規內容", "")).rstrip("。；;，,")
            if desc:
                descs[next(iter(pairs))][desc] += 1
    maxc = int(src.get("violation_max_chars", 70))
    laws: dict = {}
    for law, cnt in law_cases.most_common():
        if law not in names:
            continue
        arts = art_cases[law].most_common(int(src.get("top_articles", 6)))
        viol = []
        for art, _ in arts:
            if len(viol) >= int(src.get("top_violations", 3)):
                break
            top = descs[(law, art)].most_common(1)
            if top and top[0][1] >= int(src.get("violation_min_cases", 2)):   # 只出現一兩次的寫法不具代表性
                text = top[0][0]
                viol.append({"art": art, "text": text if len(text) <= maxc else text[:maxc] + "…", "cases": top[0][1]})
        laws[law] = {"rank": len(laws) + 1, "cases": cnt, "share": round(cnt * 100 / total, 1) if total else 0,
                     "articles": [[a, c] for a, c in arts], "violations": viol}
        if len(laws) >= int(src.get("top_laws", 10)):
            break
    unmatched = {re.sub(r"\s+", " ", n).strip(): c for n, c in law_cases.most_common() if n not in names}
    return {"year": year, "cases": total, "fetched": date.today().isoformat(), "source_name": src.get("source_name", ""),
            "dataset_url": src.get("dataset_url", ""), "laws": laws, "unmatched": dict(list(unmatched.items())[:15])}


def update_inspection_stats(names: set, fetch: bool) -> dict:
    """fetch＝True（本機排程）且快取過期或年度不同時，重新下載統計；否則沿用快取。"""
    import csv
    import io
    src = INSPECTION_SOURCE
    year = int(src["year"]) if str(src.get("year", "auto")).isdigit() else date.today().year - 1
    cache = _read_json(INSPECTION_CACHE)
    fresh = (cache.get("year") == year and cache.get("fetched")
             and (date.today() - date.fromisoformat(cache["fetched"])).days < int(src.get("refresh_days", 30)))
    if not fetch or fresh:
        return cache
    print(f"下載稽查統計資料：{src['csv_url']}")
    try:
        resp = http().get(src["csv_url"], timeout=180)
        resp.raise_for_status()
        resp.encoding = "utf-8-sig"
        stats = compute_inspection_stats(csv.DictReader(io.StringIO(resp.text)), names, src, year)
        if not stats["laws"]:
            raise ValueError("統計結果是空的（欄位或年度可能有變）")
    except Exception as e:
        print(f"  稽查統計更新失敗，沿用快取：{e}", file=sys.stderr)
        record_health("inspection", "稽查重點統計（處分資料）", "inspection", False, 0, str(e)[:200])
        return cache
    INSPECTION_CACHE.write_text(json.dumps(stats, ensure_ascii=False, indent=1), encoding="utf-8")
    record_health("inspection", "稽查重點統計（處分資料）", "inspection", True, stats["cases"])
    print(f"  稽查統計：{year} 年處分 {stats['cases']} 案，前 {len(stats['laws'])} 部法規"
          + (f"；對不到法規總覽的名稱：{'、'.join(list(stats['unmatched'])[:5])}" if stats["unmatched"] else ""))
    return stats


def inspection_focus(stats: dict) -> dict:
    """統計結果 → 網頁使用的稽查重點（排名、重點條文、常見缺失、說明）。"""
    out = {}
    for law, s in (stats.get("laws") or {}).items():
        out[law] = {"rank": s["rank"], "cases": s["cases"], "share": s["share"],
                    "focus_articles": [a for a, _ in s["articles"]],
                    "article_cases": {a: c for a, c in s["articles"]},
                    "violations": s["violations"]}
    return out


def check_duty_attachments() -> dict:
    """比對法規頁上的附表附件 FileId 與試算資料的依據版本（法務部網站僅本機排程連得到）。"""
    result = {"checked": date.today().isoformat(), "changed": [], "error": ""}
    for pcode, spec in DUTY_ATTACHMENTS.items():
        try:
            resp = http().get(f"https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode={pcode}",
                                timeout=20)
            resp.raise_for_status()
        except Exception as e:
            result["error"] = f"{spec['law']}：{e}"
            continue
        found: dict[str, str] = {}
        for fid, title in re.findall(r'LawGetFile\.ashx\?FileId=(\d+)[^"]*"[^>]*>\s*(附表[^\s<]+)', resp.text):
            found.setdefault(title, fid)
        for table, fid in spec["files"].items():
            if found.get(table) != fid:
                result["changed"].append({"law": spec["law"], "table": table, "was": fid, "now": found.get(table, "")})
    ATTACH_CHECK.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    record_health("attachments", "事業義務試算附表", "attachments", not result["error"],
                  sum(len(s["files"]) for s in DUTY_ATTACHMENTS.values()), result["error"])
    return result


def merge_registry(static_list: list[dict], xml_records: list[dict]) -> list[dict]:
    merged = [dict(item) for item in static_list]
    # 預設 src_type：guide 類保留 guide，其他靜態條目標記 static
    for item in merged:
        if "src_type" not in item:
            item["src_type"] = "static"
    by_name = {item["name"]: item for item in merged}

    for rec in xml_records:
        iso_date = roc_to_iso(rec["最新異動日期_roc"])
        law_type = rec.get("法規類別", "")
        authority = rec.get("authority") or authority_from_category(law_type)
        # 靜態清單是人工挑選的，一律保留；XML 自動帶入的才套用範圍規則（快取資料也適用）
        if rec["name"] not in by_name and not in_osh_scope(rec["name"], law_type):
            continue
        # 施行日：只保留尚未到的日期；快取的「未生效」過了施行日就視為現行
        effective = roc_to_iso(rec.get("生效日期_roc", "")) or ""
        if effective and effective <= date.today().isoformat():
            effective = ""
            if rec.get("status") == "未生效":
                rec = {**rec, "status": "現行"}
        if rec["name"] in by_name:
            entry = by_name[rec["name"]]
            entry["src_type"] = "xml"  # XML 資料庫已確認
            if iso_date:
                entry["date"] = iso_date
            if rec["法規網址"]:
                entry["source"] = rec["法規網址"]
            if rec["沿革摘要"]:
                entry["summary"] = rec["沿革摘要"]
            if rec.get("pcode"):
                entry["pcode"] = rec["pcode"]
            if rec.get("articles"):
                entry["articles"] = rec["articles"]
            if rec.get("has_table"):
                entry["has_table"] = rec["has_table"]
            # 新增欄位
            if authority and not entry.get("authority"):
                entry["authority"] = authority
            if rec.get("status"):
                entry["status"] = rec["status"]
            if rec.get("異動偵測日期"):
                entry["detected"] = rec["異動偵測日期"]
            if effective:
                entry["effective"] = effective
            if rec.get("scope"):
                entry["scope"] = rec["scope"]
            if rec.get("penalty_articles"):
                entry["penalty_articles"] = rec["penalty_articles"]
            if rec.get("deleted_articles") is not None:
                entry["deleted_articles"] = rec["deleted_articles"]
            if rec.get("chapters") is not None:
                entry["chapters"] = rec["chapters"]
            if rec.get("article_previews"):
                entry["article_previews"] = rec["article_previews"]
            if rec.get("search_text"):
                entry["search_text"] = rec["search_text"]
            if rec.get("cross_refs"):
                entry["cross_refs"] = rec["cross_refs"]
            if rec.get("latest_revision"):
                entry["latest_revision"] = rec["latest_revision"]
        else:
            merged.append({
                "name": rec["name"],
                "tier": "act" if rec.get("法規性質") == "法律" else "reg",
                "cat": guess_category(rec["name"]),
                "date": iso_date,
                "source": rec["法規網址"] or REG_SOURCE,
                "note": "XML 新增，未在原始清單中",
                "src_type": "xml",
                "pcode": rec.get("pcode", ""),
                "articles": rec.get("articles", []),
                "deleted_articles": rec.get("deleted_articles", []),
                "chapters": rec.get("chapters", []),
                "article_previews": rec.get("article_previews", {}),
                "search_text": rec.get("search_text", ""),
                "cross_refs": rec.get("cross_refs", {}),
                "latest_revision": rec.get("latest_revision", {}),
                "has_table": rec.get("has_table", False),
                "authority": authority,
                "status": rec.get("status", "現行"),
                "effective": effective,
                "detected": rec.get("異動偵測日期", ""),
                "scope": rec.get("scope", ""),
                "penalty_articles": rec.get("penalty_articles", []),
            })
    return merged


# ============================================================
# HTML 產生
# ============================================================

TEMPLATE_DIR = Path(__file__).resolve().parent / "templates"
_TPL_INCLUDE = re.compile(r"\{\{include:([\w.\-]+)\}\}")
_TPL_FIELD = re.compile(r"\{\{(\w+)\}\}")


def render_template(**values) -> str:
    """組合網頁：templates/index.html 內的 {{include:檔名}} 換成該檔內容，{{名稱}} 換成資料。

    範本是一般的 HTML／CSS／JS，大括號與反斜線照常寫，不必加倍。
    """
    html = (TEMPLATE_DIR / "index.html").read_text(encoding="utf-8")
    html = _TPL_INCLUDE.sub(lambda m: (TEMPLATE_DIR / m.group(1)).read_text(encoding="utf-8"), html)
    missing = sorted(set(_TPL_FIELD.findall(html)) - set(values))
    if missing:
        raise KeyError(f"範本用到但沒有提供的資料：{', '.join(missing)}")
    return _TPL_FIELD.sub(lambda m: str(values[m.group(1)]), html)


# 頁面瘦身：這些欄位不內嵌進頁面（條文預覽與內容搜尋改用 fulltext.json）
PAGE_OMIT_FIELDS = ("article_previews", "search_text")
LAW_DIFFS_FILE = "law_diffs.json"


def build_html(news: list[dict], registry: list[dict], directives: list[dict], output_path: Path,
               source_status: list[dict] | None = None, xml_cache_info: dict | None = None,
               law_diffs: dict | None = None, hist_counts: dict | None = None,
               drafts: list | None = None, config: dict | None = None, health: list | None = None,
               inspection: dict | None = None):
    from urllib.parse import quote as _urlq
    config = config or load_config()
    inspection = inspection if inspection is not None else _read_json(INSPECTION_CACHE)
    _base_urls = {"https://law.moj.gov.tw/", "https://law.moj.gov.tw"}

    def _fix_source(item: dict) -> dict:
        """將通用首頁 URL 轉成以法規名稱為關鍵字的搜尋連結。"""
        if item.get("source") in _base_urls:
            q = _urlq(item["name"], safe="")
            return {**item, "source": f"https://law.moj.gov.tw/LawClass/LawSearchResult.aspx?ty=keyword&p=&q={q}"}
        return item

    from datetime import timedelta, timezone
    now = datetime.now(timezone(timedelta(hours=8)))  # GitHub Actions 主機是 UTC，頁首要顯示台灣時間
    # 完整條文對照另存檔案（開抽屜或異動頁時才載入）；頁面只放每部法規的筆數摘要
    diffs_full = {n: {"prev_ver": d.get("prev_ver", ""), "changes": d["changes"], "hist": (hist_counts or {}).get(n, 0)}
                  for n, d in (law_diffs or {}).items() if d.get("changes")}
    (output_path.parent / LAW_DIFFS_FILE).write_text(json.dumps(diffs_full, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    diff_summary = {n: {"prev_ver": v["prev_ver"], "hist": v["hist"], "n": len(v["changes"]),
                        "counts": {k: sum(1 for c in v["changes"] if c["type"] == k) for k in ("mod", "add", "del")}}
                    for n, v in diffs_full.items()}
    html = render_template(
        generated_at=now.strftime("%Y-%m-%d %H:%M"),
        generated_date=now.strftime("%Y-%m-%d"),
        news_count=len(news),
        registry_count=len(registry),

        news_json=json.dumps(news, ensure_ascii=False),
        registry_json=json.dumps([{k: v for k, v in _fix_source(r).items() if k not in PAGE_OMIT_FIELDS} for r in registry],
                                 ensure_ascii=False),
        directives_json=json.dumps([_fix_source(d) for d in directives], ensure_ascii=False),
        scenarios_json=json.dumps(QUICK_SCENARIOS, ensure_ascii=False),
        categories_json=json.dumps(CATEGORIES, ensure_ascii=False),
        checklists_json=json.dumps(CHECKLISTS, ensure_ascii=False),
        applicability_json=json.dumps(APPLICABILITY_DATA, ensure_ascii=False),
        inspection_focus_json=json.dumps(inspection_focus(inspection), ensure_ascii=False),
        inspection_meta_json=json.dumps({**{k: inspection.get(k) for k in ("year", "cases", "fetched", "source_name", "dataset_url")},
                                         "basis_laws": INSPECTION_SOURCE.get("basis_laws") or []}, ensure_ascii=False),
        icons_json=json.dumps(UI_ICONS, ensure_ascii=False),
        case_hazards_json=json.dumps([{"type": h["type"], "laws": h["laws"]} for h in CASE_HAZARDS], ensure_ascii=False),
        business_classes_json=json.dumps(BUSINESS_CLASSES, ensure_ascii=False),
        business_sites_json=json.dumps(BUSINESS_SITES, ensure_ascii=False),
        osh_staffing_json=json.dumps(OSH_STAFFING, ensure_ascii=False),
        health_rules_json=json.dumps(HEALTH_SERVICE_RULES, ensure_ascii=False),
        attach_check_json=json.dumps(_read_json(ATTACH_CHECK), ensure_ascii=False),
        ui_config_json=json.dumps({k: config[k] for k in ("detect_days_options", "detect_days_default")}, ensure_ascii=False),
        update_schedule=_html_escape(str(config.get("update_schedule") or DEFAULT_CONFIG["update_schedule"])),
        cns_iso_json=json.dumps(CNS_ISO_MAP, ensure_ascii=False),
        source_status_json=json.dumps(source_status or [], ensure_ascii=False),
        health_json=json.dumps(health if health is not None else health_status(config), ensure_ascii=False),
        health_kinds_json=json.dumps(HEALTH_KIND_LABEL, ensure_ascii=False),
        xml_cache_json=json.dumps(xml_cache_info or {}, ensure_ascii=False),
        drafts_json=json.dumps(drafts or [], ensure_ascii=False, separators=(",", ":")),
        law_diffs_json=json.dumps(diff_summary, ensure_ascii=False, separators=(",", ":")),
    )
    output_path.write_text(html, encoding="utf-8")


# ============================================================
# main
# ============================================================

def law_deep_link(dashboard_url: str, rec: dict | None, name: str) -> str:
    """觀測站直達網址：#law=<pcode>（無 pcode 用法規名稱），開啟後直接顯示該法規。"""
    from urllib.parse import quote
    key = (rec or {}).get("pcode") or name
    return dashboard_url.rstrip("/") + "/#law=" + quote(key, safe="")


def _compose_update_email(changed_laws: list, new_laws: list, news_items: list,
                          law_diffs: dict | None, dashboard_url: str,
                          new_drafts: list | None = None, law_info: dict | None = None,
                          config: dict | None = None) -> tuple[str, str]:
    """組出 Email 主旨與 HTML 內文（不寄送）。"""
    config = config or load_config()
    law_info = law_info or {}
    today = datetime.now().strftime("%Y-%m-%d")
    parts = []
    if new_laws:
        parts.append(f"新增 {len(new_laws)} 筆")
    if changed_laws:
        parts.append(f"異動 {len(changed_laws)} 筆")
    if new_drafts:
        parts.append(f"新預告 {len(new_drafts)} 筆")
    subject = (
        f"[職安法規觀測站] {today} 法規更新：{'、'.join(parts)}"
        if parts
        else f"[職安法規觀測站] {today} 無法規異動"
    )

    from html import escape as esc

    def snippet(segs, limit=240):
        """變動前後對照的精簡版：相同的長段落只留頭尾，刪除用紅底刪除線、新增用綠底。"""
        out, used = [], 0
        for op, txt in segs:
            t = txt.replace("\n", " ")
            if op == "=":
                if len(t) > 36:
                    t = t[:14] + "…" + t[-14:]
                out.append(esc(t))
            else:
                if len(t) > 120:
                    t = t[:120] + "…"
                if op == "-":
                    out.append(f"<del style='background:#fee2e2;color:#991b1b'>{esc(t)}</del>")
                else:
                    out.append(f"<ins style='background:#dcfce7;color:#166534;text-decoration:none'>{esc(t)}</ins>")
            used += len(t)
            if used > limit:
                out.append("…")
                break
        return "".join(out)

    def law_meta(name):
        """修正發布日、施行日、偵測日（官方公開資料常晚於發布日，註明落差），以及直達觀測站的連結。"""
        r = law_info.get(name) or {}
        bits = []
        if r.get("date"):
            bits.append(f"修正發布 <b>{esc(r['date'])}</b>")
        if r.get("effective"):
            bits.append(f"<span style='color:#b91c1c'>施行 <b>{esc(r['effective'])}</b>（尚未施行）</span>")
        if r.get("date"):
            lag = (date.today() - date.fromisoformat(r["date"])).days
            bits.append(f"本次偵測 {today}" + (f"（官方公開資料晚 {lag} 天）" if lag > 0 else ""))
        link = law_deep_link(dashboard_url, r, name)
        return (f"<div style='font-size:12px;color:#475569;margin-bottom:6px'>{'｜'.join(bits)}"
                f"{'　' if bits else ''}<a href='{esc(link)}' style='color:#1d4ed8'>在觀測站查看 →</a></div>")
    def law_detail(name, max_arts=config["email_max_articles_per_law"]):
        ent = (law_diffs or {}).get(name) or {}
        changes = ent.get("changes") or []
        head = f"<div style='font-weight:700;font-size:14px;margin-bottom:4px'>{esc(name)}</div>" + law_meta(name)
        if not changes:
            return (f"<div style='margin:0 0 16px;padding:10px 12px;background:#f8fafc;border-radius:6px'>{head}"
                    "<div style='color:#6b7280;font-size:12.5px'>條文差異尚未同步（官方歷史版本稍後才會更新），請至觀測站查看。</div></div>")
        cnt = {"mod": 0, "add": 0, "del": 0}
        for c in changes:
            cnt[c["type"]] += 1
        label = {"mod": ("修正", "#b45309"), "add": ("增訂", "#15803d"), "del": ("刪除", "#b91c1c")}
        chips = "　".join(f"<span style='color:{label[k][1]}'>{label[k][0]} {v} 條</span>" for k, v in cnt.items() if v)
        rows = ""
        for c in changes[:max_arts]:
            lb, color = label[c["type"]]
            rows += (f"<div style='margin:6px 0;font-size:13px;line-height:1.75'>"
                     f"<b>第{esc(c['no'])}條</b> <span style='color:{color};font-size:12px'>{lb}</span><br>"
                     f"{snippet(c['segs'])}</div>")
        if len(changes) > max_arts:
            rows += f"<div style='color:#6b7280;font-size:12px'>…另有 {len(changes) - max_arts} 條，請至觀測站查看完整對照。</div>"
        prev = f"（對照前版：{esc(ent.get('prev_ver') or '—')}）"
        return (f"<div style='margin:0 0 16px;padding:10px 12px;background:#f8fafc;border-radius:6px'>{head}"
                f"<div style='font-size:12px;margin-bottom:6px'>{chips}<span style='color:#9ca3af'> {prev}</span></div>{rows}</div>")

    def law_list(items, max_show=config["email_max_changed_laws"]):
        shown = items[:max_show]
        rest = len(items) - max_show
        rows = "".join(f"<li style='margin-bottom:8px'>{esc(n)}{law_meta(n)}</li>" for n in shown)
        if rest > 0:
            rows += f"<li style='color:#6b7280'>…另有 {rest} 筆</li>"
        return f"<ul style='margin:0 0 16px;padding-left:20px'>{rows}</ul>"

    html = f"""<!DOCTYPE html><html><body style="font-family:sans-serif;max-width:620px;
margin:0 auto;color:#1e293b;background:#f8fafc;padding:16px">
<div style="background:#9c2b22;color:#fff;padding:16px 22px;border-radius:8px 8px 0 0">
  <h2 style="margin:0;font-size:18px">🏭 職安法規觀測站</h2>
  <p style="margin:4px 0 0;font-size:12px;opacity:.8">{today} 每日更新報告</p>
</div>
<div style="background:#fff;border:1px solid #e5e7eb;border-top:none;
  padding:22px 24px;border-radius:0 0 8px 8px">"""

    if new_laws:
        html += f"""
  <h3 style="color:#166534;font-size:15px;margin:0 0 8px">★ 新增法規（{len(new_laws)} 筆）</h3>
  {law_list(new_laws)}"""

    changed_only = [n for n in changed_laws if n not in set(new_laws)]
    if changed_only:
        shown = changed_only[:config["email_max_changed_laws"]]
        html += f"""
  <h3 style="color:#92400e;font-size:15px;margin:0 0 10px">↑ 法規異動（{len(changed_only)} 筆）</h3>
  {''.join(law_detail(n) for n in shown)}"""
        if len(changed_only) > len(shown):
            html += f"<p style='color:#6b7280;font-size:12px'>…另有 {len(changed_only) - len(shown)} 筆，請至觀測站查看。</p>"

    if new_drafts:
        items = "".join(
            f"<li style='margin-bottom:8px'><a href='{esc(d['url'])}' style='color:#1d4ed8;text-decoration:none'>"
            f"{esc(re.sub(r'^.*?公告[：:]', '', d['title']))}</a><br>"
            f"<span style='color:#6b7280;font-size:12px'>{esc(d.get('org') or '')}　公告 {esc(d.get('publish') or '')}"
            f"　意見截止 {esc(d.get('offline') or '—')}</span></li>"
            for d in new_drafts[:10])
        html += f"""
  <h3 style="color:#1d4ed8;font-size:15px;margin:0 0 8px">📣 新預告草案（{len(new_drafts)} 筆）</h3>
  <ul style='margin:0 0 16px;padding-left:20px'>{items}</ul>"""

    if not new_laws and not changed_only and not new_drafts:
        html += "<p style='color:#6b7280'>今日無法規異動。</p>"

    top_news = [n for n in news_items if n.get("title")][:5]
    if top_news:
        html += """
  <hr style="border:none;border-top:1px solid #e5e7eb;margin:16px 0">
  <h3 style="font-size:15px;margin:0 0 8px">📰 最新相關動態</h3>
  <ul style="margin:0 0 16px;padding-left:20px">"""
        for n in top_news:
            link = n.get("link", "")
            title = n.get("title", "")
            html += (
                f"<li style='margin-bottom:6px'>"
                f"<a href='{link}' style='color:#1d4ed8;text-decoration:none'>{title}</a>"
                f"</li>"
            )
        html += "</ul>"

    html += f"""
  <div style="text-align:center;margin-top:24px">
    <a href="{dashboard_url}" style="background:#9c2b22;color:#fff;padding:10px 28px;
      border-radius:6px;text-decoration:none;font-weight:600;font-size:14px">
      查看完整觀測站 →
    </a>
  </div>
  <p style="color:#9ca3af;font-size:11px;margin-top:20px;text-align:center;line-height:1.5">
    本郵件由職安法規觀測站的每日排程自動發送。<br>
    如需停止通知，請聯絡管理者調整收件人設定。
  </p>
</div>
</body></html>"""

    return subject, html


def send_health_alert(fails: list, config: dict) -> bool:
    """資料來源異常通知（同一次異常只寄一次）。回傳是否寄出。"""
    import smtplib
    from email.mime.text import MIMEText
    from html import escape as esc
    smtp_user, smtp_pass = os.environ.get("SMTP_USER", ""), os.environ.get("SMTP_PASS", "")
    notify_to = ", ".join(e.strip() for e in os.environ.get("NOTIFY_EMAIL", smtp_user).split(",") if e.strip())
    if not smtp_user or not smtp_pass or not notify_to:
        print("  來源異常通知：未設定 SMTP，略過。")
        return False
    rows = "".join(
        f"<li style='margin-bottom:6px'><b>{esc(h['name'])}</b>（{esc(h['kind_label'])}）<br>"
        f"<span style='color:#b91c1c'>最後成功：{esc(h.get('last_ok') or '從未成功')}，已超過 {h['stale_days']} 天</span>"
        f"{'｜' + esc(h['error']) if h.get('error') else ''}</li>" for h in fails)
    html = (f"<div style='font-family:sans-serif;max-width:620px'><h3 style='color:#b91c1c'>⚠ 資料來源異常（{len(fails)} 個）</h3>"
            f"<ul>{rows}</ul><p style='color:#6b7280;font-size:12px'>可能原因：來源網站改版、網址失效，或本機排程未執行。"
            f"恢復正常前不會重複通知。</p><p><a href='{esc(config['dashboard_url'])}'>開啟觀測站查看資料狀態</a></p></div>")
    msg = MIMEText(html, "html", "utf-8")
    msg["Subject"] = f"[職安法規觀測站] ⚠ 資料來源異常：{'、'.join(h['name'] for h in fails)[:60]}"
    msg["From"] = f"職安法規觀測站 <{smtp_user}>"
    msg["To"] = notify_to
    try:
        with smtplib.SMTP(os.environ.get("SMTP_HOST", "smtp.gmail.com"), int(os.environ.get("SMTP_PORT", "587"))) as s:
            s.ehlo(); s.starttls(); s.login(smtp_user, smtp_pass); s.send_message(msg)
        print(f"  來源異常通知已寄出：{len(fails)} 個來源。")
        return True
    except Exception as e:
        print(f"  來源異常通知寄送失敗：{e}", file=sys.stderr)
        return False


def send_update_email(changed_laws: list, new_laws: list, news_items: list,
                      law_diffs: dict | None = None, new_drafts: list | None = None,
                      law_info: dict | None = None, config: dict | None = None) -> None:
    """當法規有異動時發送 Email 通知。設定由環境變數提供，未設定則略過。"""
    import smtplib
    from email.mime.multipart import MIMEMultipart
    from email.mime.text import MIMEText

    smtp_host = os.environ.get("SMTP_HOST", "smtp.gmail.com")
    smtp_port = int(os.environ.get("SMTP_PORT", "587"))
    smtp_user = os.environ.get("SMTP_USER", "")
    smtp_pass = os.environ.get("SMTP_PASS", "")
    notify_to_raw = os.environ.get("NOTIFY_EMAIL", smtp_user)
    notify_to_list = [e.strip() for e in notify_to_raw.split(",") if e.strip()]
    notify_to = ", ".join(notify_to_list)
    config = config or load_config()
    dashboard_url = os.environ.get("DASHBOARD_URL") or config["dashboard_url"]

    if not smtp_user or not smtp_pass or not notify_to:
        print("  Email 通知：未設定 SMTP_USER / SMTP_PASS，略過。")
        return

    subject, html = _compose_update_email(changed_laws, new_laws, news_items, law_diffs, dashboard_url, new_drafts,
                                          law_info=law_info, config=config)

    try:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = f"職安法規觀測站 <{smtp_user}>"
        msg["To"] = notify_to
        msg.attach(MIMEText(html, "html", "utf-8"))

        with smtplib.SMTP(smtp_host, smtp_port) as server:
            server.ehlo()
            server.starttls()
            server.login(smtp_user, smtp_pass)
            server.sendmail(smtp_user, notify_to_list, msg.as_string())

        print(f"  Email 通知已發送至 {notify_to}（主旨：{subject}）")
    except Exception as exc:
        print(f"  Email 通知失敗：{exc}", file=sys.stderr)


def main():
    parser = argparse.ArgumentParser(description="產生職安法規觀測站儀表板")
    parser.add_argument("--law-xml", type=Path, help="全國法規資料庫公開資料的 XML 檔路徑（選填）")
    parser.add_argument("--fetch-xml", action="store_true", help="自動從全國法規資料庫下載最新 XML（優先於 --law-xml）")
    parser.add_argument("-o", "--output", type=Path, default=Path("osh_dashboard.html"))
    parser.add_argument("--history-budget", type=int, default=80, help="單次最多下載幾個歷史版本頁（避免排程逾時，未完成者次日接續）")
    parser.add_argument("--debug", action="store_true", help="印出每個新聞來源實際抓到的內容")
    parser.add_argument("--config", type=Path, default=CONFIG_PATH, help="設定檔路徑（預設 osh_config.json）")
    parser.add_argument("--detect-days", type=int, help="「近 N 天偵測到異動」的預設天數（覆寫設定檔）")
    parser.add_argument("--dashboard-url", help="通知信中觀測站網址（覆寫設定檔與 DASHBOARD_URL 環境變數）")
    parser.add_argument("--news-only", action="store_true", help="跳過法規 XML 解析，只更新新聞")
    args = parser.parse_args()
    config = load_config(args.config)
    apply_config(config)
    if args.detect_days:
        config["detect_days_default"] = args.detect_days
        if args.detect_days not in config["detect_days_options"]:
            config["detect_days_options"] = sorted(config["detect_days_options"] + [args.detect_days])
    config["dashboard_url"] = args.dashboard_url or os.environ.get("DASHBOARD_URL") or config["dashboard_url"]

    all_news = []
    source_status: list[dict] = []
    _fetch_ts = datetime.now().strftime("%Y-%m-%d %H:%M")
    for source in SOURCES:
        items = fetch_source(source, debug=args.debug)
        all_news.extend(items)
        record_health("news:" + source["name"], source["name"], "news", len(items) > 0, len(items),
                      "" if items else "未取得任何項目（網址失效或網站改版）")
        source_status.append({
            "name": source["name"], "org": source["org"],
            "type": source.get("source_type", "news"),
            "ok": len(items) > 0,
            "count": len(items),
            "ts": _fetch_ts,
        })
    # 併入存檔後再去重：舊動態不會因為掉出 RSS 而消失，來源暫時失敗時也不會整批不見
    news = dedupe_and_filter_news(merge_news_archive(all_news))
    print(f"新聞：去重、篩選後共 {len(news)} 則。")
    for item in news:
        if item.get("source_type") == "case":
            item["hazard"] = classify_hazard(item["title"])

    XML_CACHE = Path("osh_xml_records.json")

    registry = STATIC_REGISTRY
    changed_laws: list[str] = []
    new_laws_detected: list[str] = []
    law_diffs = load_law_diffs()
    if not args.news_only:
        if args.fetch_xml:
            all_xml_records: list[dict] = []
            any_ok = False
            _attach = check_duty_attachments()
            if _attach["changed"]:
                print("  ⚠ 事業義務試算依據的附表已換檔，需人工核對：" + "、".join(c["law"] + c["table"] for c in _attach["changed"]))
            for url, fname in LAW_XML_URLS:
                dest = Path(fname)
                _ok = _download_law_xml(url, dest)
                record_health("law_xml:" + fname, "全國法規資料庫 " + fname, "law_xml", _ok, 0, "" if _ok else "下載或解壓失敗")
                if _ok:
                    any_ok = True
                    all_xml_records.extend(parse_law_xml(dest))
                else:
                    print(f"  略過 {fname}，繼續下一個。", file=sys.stderr)
            if any_ok:
                # ① 自動更新偵測：比對舊快取的異動日期，列出有變動的法規
                if XML_CACHE.exists():
                    try:
                        _old_recs = {r["name"]: r for r in json.loads(XML_CACHE.read_text(encoding="utf-8"))}
                        _old = {n: r.get("最新異動日期_roc", "") for n, r in _old_recs.items()}
                        # 快取裡沒有、但異動日期很舊的法規，是收錄規則改變才補進來的，不是新制定：只記錄、不通知
                        _cutoff = (date.today() - timedelta(days=NEW_LAW_NOTIFY_DAYS)).isoformat()
                        _rescoped = [r["name"] for r in all_xml_records
                                     if r["name"] not in _old and (roc_to_iso(r.get("最新異動日期_roc", "")) or "") < _cutoff]
                        _changed = [r["name"] for r in all_xml_records
                                    if _old.get(r["name"]) != r.get("最新異動日期_roc", "") and r["name"] not in _rescoped]
                        _new_laws = [r["name"] for r in all_xml_records if r["name"] not in _old and r["name"] not in _rescoped]
                        changed_laws = _changed
                        new_laws_detected = _new_laws
                        # 異動偵測日期：官方公開資料常比發布日晚數天，記下「我們哪天抓到這一版」，網站與通知信才對得起來
                        _today = date.today().isoformat()
                        for r in all_xml_records:
                            o = _old_recs.get(r["name"])
                            if o and o.get("最新異動日期_roc", "") == r.get("最新異動日期_roc", ""):
                                r["異動偵測日期"] = o.get("異動偵測日期", "")
                            else:
                                r["異動偵測日期"] = "" if r["name"] in _rescoped else _today
                        if _rescoped:
                            print(f"  ＋ 收錄規則新增 {len(_rescoped)} 筆（異動日期早於 {_cutoff}，不寄通知）：{'、'.join(_rescoped[:4])}{'…' if len(_rescoped) > 4 else ''}")
                        if _changed:
                            print(f"  ↑ 法規異動 {len(_changed)} 筆：{'、'.join(_changed[:6])}{'…' if len(_changed) > 6 else ''}")
                        if _new_laws:
                            print(f"  ★ 新增法規 {len(_new_laws)} 筆：{'、'.join(_new_laws[:4])}")
                        if not _changed and not _new_laws:
                            print("  法規：無異動，快取為最新狀態。")
                    except Exception:
                        pass

                registry = merge_registry(STATIC_REGISTRY, all_xml_records)
                confirmed = sum(1 for r in registry if r["date"])
                print(f"法規：XML 共解析 {len(all_xml_records)} 筆，合併後共 {len(registry)} 筆，已確認日期 {confirmed} 筆。")
                law_diffs = update_law_diffs(all_xml_records)
                update_law_history(all_xml_records, args.output.parent / "history", args.history_budget)
                write_fulltext(all_xml_records, args.output.parent / "fulltext.json")
                all_xml_records = _cacheable(all_xml_records)
                XML_CACHE.write_text(
                    json.dumps(all_xml_records, ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8",
                )
                print(f"已更新法規快取 {XML_CACHE}（{len(all_xml_records)} 筆，{XML_CACHE.stat().st_size // 1024} KB）。")
            else:
                print("所有 XML 下載失敗，嘗試讀取本機法規快取…", file=sys.stderr)
                if XML_CACHE.exists():
                    all_xml_records = json.loads(XML_CACHE.read_text(encoding="utf-8"))
                    registry = merge_registry(STATIC_REGISTRY, all_xml_records)
                    confirmed = sum(1 for r in registry if r["date"])
                    print(f"法規：使用快取 {XML_CACHE}（{len(all_xml_records)} 筆），合併後共 {len(registry)} 筆，已確認日期 {confirmed} 筆。")
                elif args.law_xml and args.law_xml.exists():
                    xml_records = parse_law_xml(args.law_xml)
                    registry = merge_registry(STATIC_REGISTRY, xml_records)
                else:
                    print("無可用法規來源，法規區塊維持靜態清單。", file=sys.stderr)
        elif args.law_xml:
            if args.law_xml.exists():
                xml_records = parse_law_xml(args.law_xml)
                registry = merge_registry(STATIC_REGISTRY, xml_records)
                confirmed = sum(1 for r in registry if r["date"])
                print(f"法規：XML 解析出 {len(xml_records)} 筆，合併後共 {len(registry)} 筆，已確認日期 {confirmed} 筆。")
                XML_CACHE.write_text(
                    json.dumps(_cacheable(xml_records), ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8",
                )
                print(f"已更新法規快取 {XML_CACHE}（{len(xml_records)} 筆）。")
            else:
                print(f"找不到 {args.law_xml}，法規區塊維持靜態清單。", file=sys.stderr)
        elif XML_CACHE.exists():
            # 自動讀取本機快取（不需任何旗標）
            all_xml_records = json.loads(XML_CACHE.read_text(encoding="utf-8"))
            registry = merge_registry(STATIC_REGISTRY, all_xml_records)
            confirmed = sum(1 for r in registry if r["date"])
            print(f"法規：自動使用快取 {XML_CACHE}（{len(all_xml_records)} 筆），合併後共 {len(registry)} 筆。")

    # 計算法規快取新鮮度
    # 以紀錄內的實際擷取日期計算新鮮度（檔案 mtime 在 CI checkout 後永遠是當下，無法反映資料新舊）
    xml_cache_info: dict = {"exists": False, "age_days": None, "count": 0}
    if XML_CACHE.exists():
        _recs = json.loads(XML_CACHE.read_text(encoding="utf-8"))
        _fetched = max((r.get("資料擷取日期", "") for r in _recs), default="")
        xml_cache_info = {
            "exists": True,
            "age_days": (date.today() - date.fromisoformat(_fetched)).days if _fetched else None,
            "count": len(_recs),
            "ts": _fetched,
        }

    # 稽查重點統計：本機排程（--fetch-xml）每隔 refresh_days 天重新下載統計，其他情況沿用快取
    inspection = update_inspection_stats({r["name"] for r in registry}, fetch=args.fetch_xml and not args.news_only)

    if args.news_only:
        drafts = sorted(_read_json(DRAFT_CACHE).get("items", {}).values(), key=lambda x: x.get("publish", ""), reverse=True)
        new_drafts: list[dict] = []
    else:
        drafts, new_drafts = update_drafts()

    save_health()
    health = health_status(config)
    build_html(news, registry, STATIC_DIRECTIVES, args.output,
               source_status=source_status, xml_cache_info=xml_cache_info, law_diffs=law_diffs,
               hist_counts=load_history_counts(args.output.parent / "history"), drafts=drafts, config=config,
               health=health, inspection=inspection)
    print(f"已產生 {args.output}，用瀏覽器打開即可查看。")

    # 來源剛轉紅燈（且這次異常尚未通知過）：寄一封異常通知；恢復正常後 alerted 會被清掉
    fresh_fails = [h for h in health if h["status"] == "fail" and not h.get("alerted")]
    if args.fetch_xml and fresh_fails:
        if send_health_alert(fresh_fails, config):
            for h in fresh_fails:
                _health[h["key"]]["alerted"] = True
            save_health()

    if args.fetch_xml and (changed_laws or new_laws_detected or new_drafts):
        send_update_email(changed_laws, new_laws_detected, news, law_diffs, new_drafts,
                          law_info={r["name"]: r for r in registry}, config=config)


if __name__ == "__main__":
    main()
