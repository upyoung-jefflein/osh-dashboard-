"""前端互動測試執行程式：把 tests/ui_suite.js 注入產生好的頁面，用無頭瀏覽器跑兩階段（操作 → 重開檢查還原）。

用法：
  python tests/run_ui_tests.py [頁面路徑，預設 docs/index.html] [--browser 瀏覽器路徑] [--allow-missing-browser]
瀏覽器依序找：--browser、環境變數 OSH_TEST_BROWSER、常見的 Edge／Chrome／Chromium 位置。
全部通過結束碼 0；有失敗 1；找不到瀏覽器時 2（加 --allow-missing-browser 則視為略過，回 0）。
"""
import argparse
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.stdout.reconfigure(encoding="utf-8")

BROWSER_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    "google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge",
]
# 頁面腳本執行前就開始收集錯誤，連初始化時的錯誤也抓得到
ERROR_HOOK = ("<script>window.__testErrors=[];addEventListener('error',function(e){"
              "window.__testErrors.push(e.message+' @'+e.lineno)});</script>")


def find_browser(explicit: str | None) -> str | None:
    for c in [explicit, os.environ.get("OSH_TEST_BROWSER")] + BROWSER_CANDIDATES:
        if not c:
            continue
        if Path(c).exists():
            return c
        found = shutil.which(c)
        if found:
            return found
    return None


def run_phase(browser: str, page: Path, profile: str) -> dict:
    cmd = [browser, "--headless=new", "--disable-gpu", "--no-sandbox", "--allow-file-access-from-files",
           f"--user-data-dir={profile}", "--virtual-time-budget=30000", "--dump-dom", page.resolve().as_uri()]
    out = subprocess.run(cmd, capture_output=True, timeout=180).stdout.decode("utf-8", "replace")
    # 測試腳本是內嵌注入的，原始碼裡也有這個標籤字樣；只取內容是 JSON 的最後一個
    found = re.findall(r'<pre id="test-result">(\{.*?)</pre>', out, re.S)
    if not found:
        return {"phase": "?", "pass": 0, "fail": ["找不到測試結果（頁面可能沒有正常執行或逾時）"], "errors": []}
    return json.loads(html.unescape(found[-1]))


def main() -> int:
    ap = argparse.ArgumentParser(description="前端互動測試")
    ap.add_argument("page", nargs="?", default=str(ROOT / "docs" / "index.html"))
    ap.add_argument("--browser")
    ap.add_argument("--allow-missing-browser", action="store_true")
    args = ap.parse_args()

    browser = find_browser(args.browser)
    if not browser:
        print("前端測試：找不到可用的瀏覽器" + ("，略過。" if args.allow_missing_browser else "。"))
        return 0 if args.allow_missing_browser else 2

    src = Path(args.page)
    suite = (Path(__file__).parent / "ui_suite.js").read_text(encoding="utf-8")
    page_html = src.read_text(encoding="utf-8")
    page_html = page_html.replace("<head>", "<head>" + ERROR_HOOK, 1).replace("</body>", f"<script>{suite}</script></body>", 1)
    # 測試頁放在原頁面旁邊，相對路徑的 fulltext.json、law_diffs.json 才讀得到
    test_page = src.parent / "_ui_test_page.html"
    test_page.write_text(page_html, encoding="utf-8")
    total_fail = []
    try:
        with tempfile.TemporaryDirectory() as profile:
            for _ in range(2):   # main → reload
                r = run_phase(browser, test_page, profile)
                print(f"前端測試（{r['phase']}）：通過 {r['pass']} 項，失敗 {len(r['fail'])} 項，JS 錯誤 {len(r['errors'])} 個")
                for f in r["fail"]:
                    print("  ✗", f)
                for e in r["errors"]:
                    print("  ✗ JS 錯誤：", e)
                total_fail += r["fail"] + r["errors"]
    finally:
        test_page.unlink(missing_ok=True)
    return 1 if total_fail else 0


if __name__ == "__main__":
    sys.exit(main())
