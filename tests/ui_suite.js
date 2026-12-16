// 前端互動測試：由 tests/run_ui_tests.py 注入產生好的頁面後，以無頭瀏覽器執行。
// 分兩階段：main（操作並檢查）→ reload（重新開啟頁面，檢查選擇是否還原）。結果寫入 <pre id="test-result">。
(function () {
  var PHASE_KEY = 'osh_ui_test_phase';
  var phase = localStorage.getItem(PHASE_KEY) === 'reload' ? 'reload' : 'main';
  var passes = 0, fails = [];
  function check(name, cond, info) { if (cond) passes++; else fails.push(name + (info !== undefined ? ' → ' + info : '')); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  async function until(fn, ms) { var t = 0; while (t < (ms || 8000)) { try { if (fn()) return true; } catch (e) {} await wait(100); t += 100; } return false; }
  function report() {
    var pre = document.createElement('pre'); pre.id = 'test-result';
    pre.textContent = JSON.stringify({phase: phase, pass: passes, fail: fails, errors: window.__testErrors || []});
    document.body.appendChild(pre);
  }

  async function mainPhase() {
    // ── 事業義務試算（判定規則）
    function idx(n) { return BUSINESS_CLASSES.findIndex(function (b) { return b.item === n; }); }
    function ev(o) { return dutyEvaluate(Object.assign({item: null, sites: [], n: 0, mfgUnit: 0, petro: false, chem: false, special: 0, dispersed: false}, o)); }
    function it(r, k) { return r.items.find(function (x) { return x.key === k; }); }
    var ele = idx('電子零組件製造業'), food = idx('飲食業'), bank = idx('金融及保險業'), bld = idx('建築工程業');
    check('試算：搜尋便利商店', dutySearch('便利商店')[0].b.item === '綜合商品零售業');
    check('試算：搜尋半導體為第一類', dutySearch('半導體')[0].b.cls === 1);
    check('試算：無輸入回傳 null', ev({}) === null);
    var r = ev({item: ele, n: 29}); check('試算：第一類 29 人丙種', it(r, 'staff').text.indexOf('丙種') >= 0 && it(r, 'unit').status === 'no');
    r = ev({item: ele, n: 99}); check('試算：第一類 99 人免一級', it(r, 'unit').status === 'no');
    r = ev({item: ele, n: 100}); check('試算：第一類 100 人專責一級＋委員會', it(r, 'unit').text.indexOf('專責一級') >= 0 && it(r, 'committee').status === 'must');
    r = ev({item: ele, n: 199}); check('試算：第一類 199 人免管理系統', it(r, 'system').status === 'no');
    r = ev({item: ele, n: 200}); check('試算：第一類 200 人管理系統', it(r, 'system').status === 'must');
    r = ev({item: ele, n: 500}); check('試算：第一類 500 人無衛生管理師註記', it(r, 'staff').text.indexOf('職業衛生管理師') < 0);
    r = ev({item: ele, n: 1000}); check('試算：第一類 1000 人衛生管理師註記', it(r, 'staff').text.indexOf('職業衛生管理師') >= 0);
    r = ev({item: ele, n: 500, mfgUnit: 300}); check('試算：製造一級單位 300 人', it(r, 'mfg').text.indexOf('再至少增置') >= 0);
    r = ev({item: bld, n: 300}); check('試算：營造 300 人', r.construction && it(r, 'staff').text.indexOf('管理師一人及職業安全衛生管理員二人') >= 0);
    r = ev({item: food, n: 299}); check('試算：第二類 299 人免一級', it(r, 'unit').status === 'no');
    r = ev({item: food, n: 300}); check('試算：第二類 300 人一級（非專責）', it(r, 'unit').status === 'must' && it(r, 'unit').text.indexOf('專責') < 0);
    r = ev({item: food, n: 500}); check('試算：第二類 500 人管理系統', it(r, 'system').status === 'must');
    r = ev({item: food, n: 5}); check('試算：第二類 5 人丁種', it(r, 'owner').text.indexOf('丁種') >= 0);
    r = ev({item: ele, n: 5}); check('試算：第一類 5 人非丁種', it(r, 'owner').text.indexOf('丁種') < 0);
    r = ev({item: bank, n: 500}); check('試算：第三類 500 人', it(r, 'staff').text.indexOf('職業安全衛生管理員各一人以上') >= 0);
    r = ev({item: -1, n: 50}); check('試算：找不到行業推定第三類', r.cls === 3);
    var lab = BUSINESS_SITES.findIndex(function (s) { return s.ref.indexOf('(十七)') >= 0; });
    r = ev({item: bank, sites: [lab], n: 300}); check('試算：特定工作場所提高類別', r.cls === 2);
    r = ev({item: bank, n: 50, chem: true}); check('試算：危化品達量需管理系統', it(r, 'system').status === 'must');
    // 多據點（總機構＋分部）
    function M(item, br) { return dutyEvaluate({mode: 'multi', item: item, sites: [], branches: br.map(function (b) { return Object.assign({name: 'x', n: 0, item: ''}, b); })}); }
    r = M(bank, [{n: 2000}, {n: 999}]); check('多據點：第三類 2999 人未達', r.total === 2999 && r.hq.items[0].status === 'no');
    r = M(bank, [{n: 2000}, {n: 1000}]); check('多據點：第三類 3000 人總機構', r.hq.items[0].status === 'must');
    r = M(food, [{n: 300}, {n: 200}]); check('多據點：第二類 500 人一級', r.hq.items[0].text.indexOf('一級管理單位') >= 0);
    r = M(food, [{n: 300}, {n: 250, item: String(ele)}]); check('多據點：分部另選行業', r.branches[1].cl.cls === 1 && r.branches[0].cl.cls === 2);
    r = M(food, [{n: 0}]); check('多據點：總人數 0', r.hq === null);
    // 勞工健康服務：現行與修正版並列、第 13 條條件以參數區分
    var hs = ev({item: food, n: 500, special: 10, dispersed: true}).health;
    check('健康服務：兩版並列', hs.length === 2 && !hs[0].effective && hs[1].effective);
    check('健康服務：現行版有特別危害仍可用第13條', !!hs[0].alt && !hs[1].alt);
    hs = ev({item: ele, n: 1000}).health;
    check('健康服務：第一類 1000 人醫師', hs[0].lines[0].text === '3 次/月' && hs[1].lines[0].text === '3 次/月');
    check('健康服務：頻率換算相同', _normFreq('4 次/年') === _normFreq('1 次/3 個月'));

    // ── 法規總覽：篩選、近期偵測、圖示、說明
    await until(function () { return document.querySelectorAll('#registryBody tr').length > 0; });
    check('總覽：有法規列', document.querySelectorAll('#registryBody tr').length > 0);
    document.querySelector('[data-lawfilter="upcoming"]').click();
    var up = REGISTRY.filter(function (x) { return x.effective; }).length;
    check('總覽：即將施行筆數', document.querySelectorAll('#registryBody tr').length === Math.min(up, REGISTRY_PAGE_SIZE), up);
    document.querySelector('[data-lawfilter="detected"]').click();
    check('總覽：偵測天數選項來自設定', document.querySelectorAll('#detectDays option').length === UI_CONFIG.detect_days_options.length);
    check('總覽：偵測篩選顯示天數', !document.getElementById('detectDaysBox').hidden);
    document.querySelector('[data-lawfilter="all"]').click();
    ['timeline', 'graph', 'matrix', 'penalty', 'table'].forEach(function (v) { document.querySelector('[data-regview="' + v + '"]').click(); });
    await wait(100);   // MutationObserver 非同步套用圖示
    var noIc = Array.from(document.querySelectorAll('[data-ic]:not(.ti)')).map(function (e) { return e.dataset.ic; });
    check('圖示：全部套上圖示字型', noIc.length === 0, noIc.length + ' 個：' + Array.from(new Set(noIc)).join(','));
    // 只檢查介面元件（按鈕、標籤、標題、側欄），新聞標題等外部資料可能本來就含 emoji
    var chrome = Array.from(document.querySelectorAll('button, .badge, h2, h3, summary, .sidebar, .topbar')).map(function (e) { return e.innerText; }).join(' ');
    check('圖示：介面沒有 emoji', !/[\u{1F300}-\u{1FAFF}☀-➿⭐]/u.test(chrome));
    var notes = document.querySelectorAll('details.note');
    check('說明：ⓘ 摺疊說明', notes.length >= 5 && Array.from(notes).every(function (d) { return !d.open; }), notes.length);

    // ── 資料來源狀態
    openDataStatus();
    check('資料狀態：每個來源一列', document.querySelectorAll('#ds-content .ds-row').length >= HEALTH.length, HEALTH.length);
    check('資料狀態：燈號圖示', document.querySelectorAll('#ds-content .ds-row:not(.ds-extra) .ds-ic').length === HEALTH.length);
    check('資料狀態：分組不重複', (function () { var hd = Array.from(document.querySelectorAll('#ds-content .ds-section-hd')).map(function (e) { return e.textContent; }); return hd.length === new Set(hd).size; })());
    closeDataStatus();

    // ── 抽屜：條文對照延遲載入、條文預覽、直達網址
    var withDiff = REGISTRY.find(function (x) { return LAW_DIFFS[x.name] && LAW_DIFFS[x.name].n; });
    if (withDiff) {
      openDrawer(withDiff);
      check('直達網址：開抽屜更新網址', location.hash === '#law=' + encodeURIComponent(withDiff.pcode || withDiff.name), location.hash);
      var loaded = await until(function () { return document.querySelector('#diff-wrap .diff-card'); });
      check('延遲載入：條文對照', loaded);
      var prevOk = await until(function () { return document.querySelector('#drawer-body .art-chip[data-prev]'); });
      check('延遲載入：條文預覽', prevOk);
      closeDrawer();
      check('直達網址：關抽屜清除網址', location.hash === '', location.hash);
    }
    location.hash = '#law=' + encodeURIComponent('職業安全衛生法');
    var byHash = await until(function () { return document.getElementById('law-drawer').classList.contains('open'); }, 3000);
    check('直達網址：用網址開法規', byHash && document.getElementById('drawer-title').textContent.indexOf('職業安全衛生法') === 0);
    closeDrawer();

    // ── 稽查重點：依官方處分資料統計，標示年度、件數與出處
    var insName = Object.keys(INSPECTION_FOCUS).find(function (n) { return INSPECTION_FOCUS[n].rank === 1; });
    check('稽查重點：有統計資料', !!insName && INSPECTION_META.year > 2000 && INSPECTION_META.cases > 0, JSON.stringify(INSPECTION_META));
    var insLaw = insName && REGISTRY.find(function (x) { return x.name === insName; });
    if (insLaw) {
      openDrawer(insLaw);
      var ir = document.querySelector('#drawer-body .inspect-rank');
      check('稽查重點：抽屜顯示年度與件數', !!ir && ir.textContent.indexOf(INSPECTION_META.year + ' 年處分件數第 1 名') === 0, ir && ir.textContent);
      check('稽查重點：抽屜有資料來源', !!document.querySelector('#drawer-body details.note a[href*="data.gov.tw"]'));
      closeDrawer();
    }
    var ft = document.querySelector('footer .footer-line');
    check('頁尾：顯示自動更新頻率', !!ft && ft.textContent.indexOf('自動更新') >= 0 && document.querySelector('footer').textContent.indexOf('不會自動更新') < 0);

    // ── 異動與預告（需完整條文對照）、其他分頁
    switchTab('changes');
    var chg = await until(function () { var t = document.getElementById('changesList').textContent; return t && t.indexOf('載入') < 0; });
    check('異動頁：載入完成', chg);
    document.querySelector('[data-chgmode="drafts"]').click();
    check('預告草案：有資料', DRAFTS.length > 0 && document.getElementById('draftMeta').textContent.length > 0);
    document.querySelector('[data-chgmode="changes"]').click();
    switchTab('news');
    check('動態：有項目', document.querySelectorAll('#newsList .item').length > 0);
    switchTab('duty'); switchTab('lookup');
    check('情境：卡片圖示', document.querySelectorAll('.scenario-card .sc-icon.ti').length === SCENARIOS.length);
    switchTab('registry');

    // ── 選擇記憶：設定一組，下一階段重開頁面檢查
    document.querySelectorAll('#catFilters .cat-btn')[2].click();
    document.querySelector('[data-sort="name"]').click();
    var ls = document.getElementById('lawSearch'); ls.value = '規則'; ls.dispatchEvent(new Event('input'));
    document.querySelector('[data-srctype="event"]').click();
    switchTab('changes');
    var cd = document.getElementById('chgDays'); cd.value = '365'; cd.dispatchEvent(new Event('change'));
    await wait(400);
    var p = JSON.parse(localStorage.getItem('osh_ui') || '{}');
    check('選擇記憶：已儲存', p.tab === 'tab-changes' && p.sortMode === 'name' && p.lawSearch === '規則' && p.chgDays === '365' && (p.srcTypes || []).indexOf('event') >= 0, JSON.stringify(p));
    localStorage.setItem(PHASE_KEY, 'reload');
  }

  async function reloadPhase() {
    await wait(300);
    check('還原：所在分頁', document.querySelector('.tabpanel.active').id === 'tab-changes');
    check('還原：排序', (document.querySelector('[data-sort].active') || {}).dataset.sort === 'name');
    check('還原：搜尋字', document.getElementById('lawSearch').value === '規則');
    check('還原：動態來源', document.querySelector('[data-srctype="event"]').classList.contains('active'));
    check('還原：異動天數', document.getElementById('chgDays').value === '365');
    check('還原：分類', (document.querySelector('#catFilters .cat-btn.active') || {}).dataset.cat === CATEGORIES[1]);
    localStorage.removeItem(PHASE_KEY);
    localStorage.removeItem('osh_ui');
  }

  setTimeout(function () {
    (phase === 'main' ? mainPhase() : reloadPhase())
      .catch(function (e) { fails.push('測試程式例外：' + e.message); })
      .then(report);
  }, 900);
})();
