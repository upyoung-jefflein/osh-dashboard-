# 每日法規更新：由 Windows 工作排程器在台灣網路執行
# （GitHub Actions 連不到 sendlaw.moj.gov.tw / law.moj.gov.tw）。
# 在獨立的 clone 執行，不會動到開發用的工作目錄。
# 注意：本檔需存成 UTF-8 含 BOM，Windows PowerShell 5.1 才能正確讀取中文。

$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot
$log  = Join-Path $repo 'daily_update.log'
if ((Test-Path $log) -and (Get-Item $log).Length -gt 1MB) { Move-Item $log "$log.old" -Force }
Start-Transcript -Path $log -Append | Out-Null

$env:PYTHONIOENCODING = 'utf-8'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
# 工作排程器的環境變數可能是舊的，寄信設定直接從使用者設定讀取
foreach ($name in 'SMTP_USER', 'SMTP_PASS', 'NOTIFY_EMAIL') {
    $val = [Environment]::GetEnvironmentVariable($name, 'User')
    if ($val) { Set-Item -Path "env:$name" -Value $val }
}

# 網頁輸出（測試通過才更新）與資料狀態（一律保存，否則隔天會重複偵測、重複寄信）
$pageFiles  = 'docs/index.html', 'docs/law_diffs.json', 'docs/history', 'docs/fulltext.json'
$stateFiles = 'osh_drafts.json', 'osh_xml_records.json', 'osh_law_diffs.json', 'osh_law_snapshots.json',
              'osh_news_archive.json', 'osh_attachment_check.json', 'osh_source_health.json', 'osh_inspection_stats.json'

Set-Location $repo
$ok = $false
$testsFailed = $false
for ($attempt = 1; $attempt -le 2 -and -not $ok; $attempt++) {
    Write-Output "=== 第 $attempt 次嘗試  $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
    git fetch origin
    if ($LASTEXITCODE -ne 0) { Write-Output 'git fetch 失敗'; continue }
    git reset --hard origin/main

    py osh_dashboard.py --fetch-xml -o docs/index.html
    if ($LASTEXITCODE -ne 0) { Write-Output "產生器失敗（結束碼 $LASTEXITCODE）"; continue }

    # 自動測試：核心邏輯＋前端互動；找不到瀏覽器時略過前端測試
    py tests/test_core.py
    $testsOk = ($LASTEXITCODE -eq 0)
    if ($testsOk) {
        py tests/run_ui_tests.py docs/index.html --allow-missing-browser
        $testsOk = ($LASTEXITCODE -eq 0)
    }
    if ($testsOk) {
        git add @pageFiles @stateFiles
    } else {
        # 程式問題重試也不會好，而且重跑會重複寄信：只保存資料狀態，網頁維持上一版
        Write-Output '自動測試失敗：只提交資料狀態，不更新網頁'
        $testsFailed = $true
        git add @stateFiles
    }
    git diff --staged --quiet
    if ($LASTEXITCODE -eq 0) { Write-Output '沒有異動'; $ok = $true; break }

    # 新的 clone 沒有使用者身分，逐次指定，不改 git config
    git -c user.name=JeffLein -c user.email=jeff.lein@upyoung.com.tw commit -m "auto(local): law update $(Get-Date -Format 'yyyy-MM-dd')"
    if ($LASTEXITCODE -ne 0) { Write-Output "git commit 失敗（結束碼 $LASTEXITCODE）"; continue }
    git push
    if ($LASTEXITCODE -eq 0) { $ok = $true }
    elseif ($testsFailed) { Write-Output 'push 被拒，測試失敗時不重跑（避免重複寄信）'; break }
    else { Write-Output 'push 被拒，從最新的 origin/main 重來' }
}

Write-Output "=== 結束 ok=$ok 測試失敗=$testsFailed  $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
Stop-Transcript | Out-Null
if (-not $ok -or $testsFailed) { exit 1 }
