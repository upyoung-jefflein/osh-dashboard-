"""後端核心邏輯測試（只需 Python 標準函式庫）。

執行：python tests/test_core.py
全部通過時結束碼為 0，任一項失敗為 1。
"""
import importlib.util
import json
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.stdout.reconfigure(encoding="utf-8")

spec = importlib.util.spec_from_file_location("osh", ROOT / "osh_dashboard.py")
osh = importlib.util.module_from_spec(spec)
spec.loader.exec_module(osh)

passed, failed = 0, []


def check(name, cond, info=""):
    global passed
    if cond:
        passed += 1
    else:
        failed.append(f"{name}{'：' + str(info) if info else ''}")


# ── 設定檔：缺少欄位用預設值補上，規則類參數可覆寫
with tempfile.TemporaryDirectory() as d:
    cfg_path = Path(d) / "cfg.json"
    cfg_path.write_text(json.dumps({"detect_days_default": 30, "osh_keywords": ["測試關鍵字"]}, ensure_ascii=False), encoding="utf-8")
    cfg = osh.load_config(cfg_path)
    check("設定檔：覆寫值", cfg["detect_days_default"] == 30)
    check("設定檔：缺欄位補預設", cfg["email_max_changed_laws"] == osh.DEFAULT_CONFIG["email_max_changed_laws"])
    check("設定檔：規則類預設值", isinstance(cfg.get("category_rules"), list) and cfg["category_rules"])
    osh.apply_config(cfg)
    check("設定檔：套用規則類參數", osh.OSH_KEYWORDS == ["測試關鍵字"])
    osh.apply_config(osh.load_config())          # 還原成專案設定
    check("設定檔：還原專案設定", "職業安全衛生" in osh.OSH_KEYWORDS)
    bad = Path(d) / "bad.json"
    bad.write_text("{ 壞掉的 json", encoding="utf-8")
    check("設定檔：格式錯誤時用預設", osh.load_config(bad)["dashboard_url"] == osh.DEFAULT_CONFIG["dashboard_url"])

# ── 收錄範圍、分類、職災類型
check("範圍：職安目整目收錄", osh.in_osh_scope("任意名稱辦法", "行政＞勞動部＞職業安全衛生目"))
check("範圍：周邊目需關鍵字", not osh.in_osh_scope("勞工保險條例", "行政＞勞動部＞勞動保險目"))
check("範圍：周邊目含關鍵字", osh.in_osh_scope("勞工職業災害保險失能給付標準", "行政＞勞動部＞勞動保險目"))
check("範圍：他部會排除", not osh.in_osh_scope("食品安全衛生管理法", "行政＞衛生福利部＞食品藥物管理目"))
check("分類：職災保險", osh.guess_category("勞工職業災害保險醫療給付項目及支付標準") == "職業災害")
check("分類：機械", osh.guess_category("固定式起重機安全檢查構造標準") == "機械設備")
check("分類：無法歸類", osh.guess_category("某某辦法") == "其他")
check("職災類型：墜落", osh.classify_hazard("從事屋頂作業發生墜落致死災害") == "墜落滾落")
check("職災類型：其他", osh.classify_hazard("勞工發生不明原因災害") == "其他")

# ── 資料來源監控：綠／黃／紅燈判斷
now = osh._now_tw()
old = (osh.datetime.strptime(now, "%Y-%m-%d %H:%M") - timedelta(days=10)).strftime("%Y-%m-%d %H:%M")
osh._health = {
    "a": {"name": "正常", "kind": "news", "last_try": now, "last_try_ok": True, "last_ok": now, "count": 1},
    "b": {"name": "最近失敗", "kind": "news", "last_try": now, "last_try_ok": False, "last_ok": now, "count": 0},
    "c": {"name": "過期", "kind": "news", "last_try": now, "last_try_ok": False, "last_ok": old, "count": 0},
    "d": {"name": "從未成功", "kind": "drafts", "last_try": now, "last_try_ok": False, "count": 0},
}
st = {h["key"]: h["status"] for h in osh.health_status(osh.load_config())}
check("監控：綠燈", st["a"] == "ok", st)
check("監控：黃燈", st["b"] == "warn", st)
check("監控：紅燈（超過天數）", st["c"] == "fail", st)
check("監控：紅燈（從未成功）", st["d"] == "fail", st)
osh.record_health("a", "正常", "news", False, 0, "測試")
check("監控：失敗保留上次成功時間", osh._health["a"]["last_ok"] == now and osh._health["a"]["last_try_ok"] is False)
osh.record_health("c", "過期", "news", True, 3)
check("監控：恢復後清除已通知", osh._health["c"]["alerted"] is False and osh._health["c"]["last_ok"] == osh._health["c"]["last_try"])
osh._health = None

# ── 通知信：日期、落差天數、直達連結
reg = {"某辦法": {"name": "某辦法", "date": (date.today() - timedelta(days=11)).isoformat(), "effective": "2099-01-01", "pcode": "N9999999"}}
subject, html = osh._compose_update_email(["某辦法"], [], [], {}, "https://example.org/osh/", [], law_info=reg, config=osh.load_config())
check("通知信：主旨", "異動 1 筆" in subject)
check("通知信：修正發布日", reg["某辦法"]["date"] in html)
check("通知信：施行日", "2099-01-01" in html and "尚未施行" in html)
check("通知信：落差天數", "晚 11 天" in html)
check("通知信：直達連結", "https://example.org/osh/#law=N9999999" in html)
check("直達連結：無 pcode 用名稱", osh.law_deep_link("https://x.org", {}, "職業安全衛生法").endswith("#law=%E8%81%B7%E6%A5%AD%E5%AE%89%E5%85%A8%E8%A1%9B%E7%94%9F%E6%B3%95"))

# ── 健康服務規則：現行版與修正版並存、參數表達差異
labels = [r["version_label"] for r in osh.HEALTH_SERVICE_RULES]
check("健康服務：兩版並列", len(osh.HEALTH_SERVICE_RULES) == 2, labels)
check("健康服務：現行版有適用期限", osh.HEALTH_SERVICE_RULES[0]["until"] and not osh.HEALTH_SERVICE_RULES[0]["effective"])
check("健康服務：第13條條件以參數表達",
      osh.HEALTH_SERVICE_RULES[0]["art13_requires_no_special"] is False and osh.HEALTH_SERVICE_RULES[1]["art13_requires_no_special"] is True)

# ── 圖示對照表：前端用到的代號都要在表裡
tpl = "".join(p.read_text(encoding="utf-8") for p in sorted(osh.TEMPLATE_DIR.iterdir()) if p.is_file())
import re
used = set(re.findall(r'data-ic="([a-z0-9-]+)"', tpl)) | {k for k in re.findall(r"ic\('([a-z0-9-]+)'", tpl) if not k.endswith("-")}
missing = sorted(k for k in used if k not in osh.UI_ICONS)
check("圖示：代號都在對照表", not missing, missing)
check("圖示：介面不再使用 emoji", not re.findall("[\U0001F300-\U0001FAFF☀-➿⭐]", tpl))

# ── 連線憑證：預設驗證憑證（只放寬嚴格檢查），strict 完整檢查，off 才不驗證
import ssl
def _ctx(mode):
    osh.TLS_MODE = mode
    s = osh.http()
    pm = getattr(s.get_adapter("https://example.org/"), "poolmanager", None)
    return s, pm.connection_pool_kw.get("ssl_context") if pm else None
s, c = _ctx("relaxed")
check("憑證：預設會驗證", s.verify is True and c.verify_mode == ssl.CERT_REQUIRED and c.check_hostname)
check("憑證：預設只放寬嚴格檢查", not (c.verify_flags & getattr(ssl, "VERIFY_X509_STRICT", 0)))
s, c = _ctx("strict")
check("憑證：strict 完整檢查", s.verify is True and c.verify_mode == ssl.CERT_REQUIRED)
s, c = _ctx("off")
check("憑證：off 才不驗證", s.verify is False)
s, c = _ctx("亂填")
check("憑證：無效設定退回預設", s.verify is True and c is not None)
osh.TLS_MODE = "relaxed"

# ── 稽查統計：處分書條文寫法解析與計數規則
_n = {"職業安全衛生法", "職業安全衛生設施規則", "營造安全衛生設施標準"}
_al = osh.INSPECTION_SOURCE["law_aliases"]
check("稽查統計：條號寫法統一", osh._norm_cite_art("11之1") == "11-1" and osh._norm_cite_art("128", "1") == "128-1"
      and osh._norm_cite_art("016") == "16" and osh._norm_cite_art("１１－１") == "11-1")
check("稽查統計：法規名稱正規化", osh._norm_cite_law("營造安全衛生設施標", "", _n, _al) == "營造安全衛生設施標準"
      and osh._norm_cite_law("同規則", "職業安全衛生設施規則", _n, _al) == "職業安全衛生設施規則"
      and osh._norm_cite_law("項暨職業安全衛生法", "", _n, _al) == "職業安全衛生法"
      and osh._norm_cite_law("職安法", "", _n, _al) == "職業安全衛生法")
_rows = [
    {"處分日期": "20250105", "違法法規法條": "營造安全衛生設施標準第19條第1項暨職業安全衛生法第6條第1項", "違反法規內容": "未設置護欄。"},
    {"處分日期": "20250106", "違法法規法條": "營造安全衛生設施標準第19條暨職業安全衛生法第6條", "違反法規內容": "未設置護欄"},
    {"處分日期": "20250107", "違法法規法條": "職業安全衛生法第27條第1項", "違反法規內容": "未採取連繫與調整"},
    {"處分日期": "20250108", "違法法規法條": "職業安全衛生設施規則第128條之1第7款暨同規則第116條", "違反法規內容": "x"},
    {"處分日期": "20240101", "違法法規法條": "職業安全衛生法第37條", "違反法規內容": "y"},
]
_st = osh.compute_inspection_stats(_rows, _n, {**osh.INSPECTION_SOURCE, "violation_min_cases": 2}, 2025)
_L = _st["laws"]
check("稽查統計：只算指定年度", _st["cases"] == 4, _st["cases"])
check("稽查統計：職安法第6條為處罰依據不計入", _L["營造安全衛生設施標準"]["cases"] == 2 and _L["職業安全衛生法"]["articles"] == [["27", 1]], _L)
check("稽查統計：依案件數排名", _L["營造安全衛生設施標準"]["rank"] == 1)
check("稽查統計：同規則與「條之1」", dict(map(tuple, _L["職業安全衛生設施規則"]["articles"])) == {"128-1": 1, "116": 1})
check("稽查統計：常見缺失取最常見寫法且達門檻",
      _L["營造安全衛生設施標準"]["violations"] == [{"art": "19", "text": "未設置護欄", "cases": 2}] and _L["職業安全衛生法"]["violations"] == [])
_f = osh.inspection_focus(_st)
check("稽查統計：網頁資料格式", _f["營造安全衛生設施標準"]["focus_articles"] == ["19"] and _f["營造安全衛生設施標準"]["article_cases"] == {"19": 2})

# ── 物件型設定逐欄合併：設定檔只寫部分欄位時，其餘用預設值
osh.apply_config({"draft_source": {"page_size": 10}})
check("設定：物件型設定逐欄合併", osh.DRAFT_SOURCE["page_size"] == 10 and osh.DRAFT_SOURCE["endpoint"].startswith("https://"))
osh.apply_config(osh.load_config())

# ── 資料表引用的法規名稱都要存在於法規總覽（避免改名或刪除後連結失效）
_xml = json.loads((ROOT / "osh_xml_records.json").read_text(encoding="utf-8"))
_names = {r["name"] for r in osh.STATIC_REGISTRY} | {r["name"] for r in _xml}
_refs = {"情境": [l for s in osh.QUICK_SCENARIOS for l in s["laws"]], "適用對象": list(osh.APPLICABILITY_DATA),
         "稽核清單": list(osh.CHECKLISTS), "稽查重點": list(osh._read_json(osh.INSPECTION_CACHE).get("laws", {})),"標準對照": list(osh.CNS_ISO_MAP),
         "職災類型": [l for h in osh.CASE_HAZARDS for l in h.get("laws", [])]}
for _k, _v in _refs.items():
    _miss = sorted(set(_v) - _names)
    check(f"法規名稱：{_k}引用的法規都存在", not _miss, _miss)

# ── 資料表：每個 data/*.json 都要有說明與內容
for p in sorted(osh.DATA_DIR.glob("*.json")):
    d = json.loads(p.read_text(encoding="utf-8"))
    check(f"資料表：{p.name} 有說明與內容", d.get("_說明") and d.get("data"))
try:
    osh.render_template()
    check("範本：缺資料時明確報錯", False)
except KeyError as e:
    check("範本：缺資料時明確報錯", "registry_json" in str(e), str(e))

print(f"後端測試：通過 {passed} 項，失敗 {len(failed)} 項")
for f in failed:
    print("  ✗", f)
sys.exit(1 if failed else 0)
