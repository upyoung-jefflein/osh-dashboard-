
  window.onerror = function(msg, src, line, col, err) {
    var d = document.createElement("div");
    d.style.cssText = "background:var(--danger);color:var(--white);padding:12px 16px;position:fixed;top:0;left:0;right:0;z-index:9999;font-size:0.875rem";
    d.textContent = "JS 錯誤（第 " + line + " 行）：" + msg;
    document.body && document.body.prepend(d);
    return false;
  };
  const NEWS = {{news_json}};
  const REGISTRY = {{registry_json}};
  const DIRECTIVES = {{directives_json}};
  const SCENARIOS = {{scenarios_json}};
  const CATEGORIES = {{categories_json}};
  const CHECKLISTS = {{checklists_json}};
  const APPLICABILITY = {{applicability_json}};
  const INSPECTION_FOCUS = {{inspection_focus_json}};
  const INSPECTION_META = {{inspection_meta_json}};  // 稽查重點的統計年度、案件數、資料來源
  function inspectTip(fi) {
    return '依職安署處分資料統計：' + INSPECTION_META.year + ' 年處分件數第 ' + fi.rank + ' 名（' + fi.cases.toLocaleString() + ' 案）';
  }
  const CASE_HAZARDS = {{case_hazards_json}};
  const BUSINESS_CLASSES = {{business_classes_json}};
  const BUSINESS_SITES = {{business_sites_json}};
  const OSH_STAFFING = {{osh_staffing_json}};
  const HEALTH_RULES = {{health_rules_json}};
  const ATTACH_CHECK = {{attach_check_json}};
  const UI_CONFIG = {{ui_config_json}};
  var _uiRestoring = true;  // 載入還原完成前不存介面選擇（見 restoreUiPrefs）
  // ── 圖示：<i data-ic="代號"> 依 ICONS 對照表套上圖示字型；新加入畫面的元素也自動套用
  const ICONS = {{icons_json}};
  function ic(key, cls) { return '<i data-ic="' + key + '"' + (cls ? ' class="' + cls + '"' : '') + ' aria-hidden="true"></i>'; }
  function applyIcons(root) {
    (root || document).querySelectorAll('[data-ic]').forEach(function(el) {
      var name = ICONS[el.dataset.ic];
      if (!name || el.dataset.icDone === name) return;
      el.classList.forEach(function(c) { if (/^ti(-|$)/.test(c)) el.classList.remove(c); });
      el.classList.add('ti', 'ti-' + name);
      el.dataset.icDone = name;
      if (!el.hasAttribute('aria-hidden')) el.setAttribute('aria-hidden', 'true');
    });
  }
  applyIcons(document);
  new MutationObserver(function(muts) {
    muts.forEach(function(m) { m.addedNodes.forEach(function(n) { if (n.nodeType === 1) { if (n.dataset && n.dataset.ic) applyIcons(n.parentNode); else applyIcons(n); } }); });
  }).observe(document.body, {childList: true, subtree: true});
  // 圖示字型載入失敗：隱藏圖示，純圖示按鈕改顯示文字（取 aria-label）
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function() {
    if (!document.fonts.check('16px "tabler-icons"')) document.documentElement.classList.add('no-icon-font');
  });
  const CNS_ISO = {{cns_iso_json}};
  const SOURCE_STATUS = {{source_status_json}};
  const HEALTH = {{health_json}};
  const HEALTH_KINDS = {{health_kinds_json}};  // 資料來源種類：顯示順序與名稱
  const XML_CACHE_INFO = {{xml_cache_json}};
  const LAW_DIFFS = {{law_diffs_json}};
  const DRAFTS = {{drafts_json}};
  const TIER_LABEL = {act:"法律",reg:"法規命令",dir:"行政規則",notice:"公告",guide:"技術指引"};
  const STORE_KEY = "osh_state_v2";
  let state;
  try {
    state = JSON.parse(localStorage.getItem(STORE_KEY) || '{"read":{},"starred":{},"starredLaws":{}}');
  } catch(e) {
    state = {"read":{},"starred":{},"starredLaws":{}};
  }
  if (!state || typeof state !== "object") state = {"read":{},"starred":{},"starredLaws":{}};
  if (!state.read || typeof state.read !== "object") state.read = {};
  if (!state.starred || typeof state.starred !== "object") state.starred = {};
  if (!state.starredLaws || typeof state.starredLaws !== "object") state.starredLaws = {};
  if (!state.boards || !Array.isArray(state.boards)) state.boards = [];
  if (!state.readLater || typeof state.readLater !== "object") state.readLater = {};
  if (!Array.isArray(state.mutedKeywords)) state.mutedKeywords = [];
  if (typeof state.autoMarkRead === "undefined") state.autoMarkRead = false;
  if (!state.lawLastSeen || typeof state.lawLastSeen !== "object") state.lawLastSeen = {};
  // 「訂閱」已併入「收藏」：舊訂閱視為收藏；收藏法規以目前版本為基準，之後有新修正才提示
  if (state.subscribedLaws && typeof state.subscribedLaws === "object")
    Object.keys(state.subscribedLaws).forEach(function(n) { state.starredLaws[n] = true; });
  delete state.subscribedLaws;
  REGISTRY.forEach(function(r) {
    if (state.starredLaws[r.name] && !state.lawLastSeen[r.name] && r.date) state.lawLastSeen[r.name] = r.date;
  });
  if (!state.checklists || typeof state.checklists !== "object") state.checklists = {};
  if (!state.readLaws || typeof state.readLaws !== "object") state.readLaws = {};

  let newsFilter = "unread", lawFilter = "all", catFilter = "all", sortMode = "date";
  let regViewMode = "table", penaltyFilter = false, inspectFilter = false;
  var detectDays = UI_CONFIG.detect_days_default;
  function isDetectedRecent(r) { return !!r.detected && r.detected >= _isoDaysAgo(detectDays); }
  let _fuseIndex = null, _graphSim = null;
  var currentBoard = null;
  var srcTypeFilter = new Set(["news", "notice", "case"]); // 預設隱藏活動訊息
  var hazardFilter = "";   // 職災案例：災害類型
  var caseLawFilter = "";  // 職災案例：從法規抽屜帶過來的法規名稱
  var registryPage = 1;
  var REGISTRY_PAGE_SIZE = 30;
  var _regRows = [];

  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); updateBadges(); }
  function idOf(item) { return item.date + "|" + item.title; }

  // ① 閱讀進度條
  window.addEventListener("scroll", function() {
    const el = document.getElementById("read-progress");
    const max = document.documentElement.scrollHeight - window.innerHeight;
    el.style.width = (max > 0 ? Math.round(window.scrollY / max * 100) : 0) + "%";
  }, {passive: true});

  // ② 視圖切換（摘要 / 列表 / 僅標題）
  let viewMode = localStorage.getItem("osh_view") || "magazine";
  function applyView() {
    const list = document.getElementById("newsList");
    list.classList.toggle("list-view", viewMode === "list");
    list.classList.toggle("title-view", viewMode === "title");
    document.getElementById("vbtn-magazine").classList.toggle("active", viewMode === "magazine");
    document.getElementById("vbtn-list").classList.toggle("active", viewMode === "list");
    var vbtnTitle = document.getElementById("vbtn-title");
    if (vbtnTitle) vbtnTitle.classList.toggle("active", viewMode === "title");
    localStorage.setItem("osh_view", viewMode);
  }
  document.getElementById("vbtn-magazine").onclick = function() { viewMode = "magazine"; applyView(); };
  document.getElementById("vbtn-list").onclick = function() { viewMode = "list"; applyView(); };
  document.getElementById("vbtn-title").onclick = function() { viewMode = "title"; applyView(); };

  // ③ Badge 計數（未讀 / 已收藏 / 稍後閱讀 / 全部）
  function updateBadges() {
    var unread = NEWS.filter(function(n) { return !state.read[idOf(n)]; }).length;
    var starred = NEWS.filter(function(n) { return !!state.starred[idOf(n)]; }).length;
    var rl = Object.keys(state.readLater).length;
    document.getElementById("badge-all").textContent = NEWS.length || "";
    document.getElementById("badge-unread").textContent = unread || "";
    document.getElementById("badge-starred").textContent = starred || "";
    var rlBadge = document.getElementById("badge-rl");
    if (rlBadge) rlBadge.textContent = rl || "";
  }

  // ④ Skeleton 骨架屏
  function showSkeleton() {
    document.getElementById("newsList").innerHTML =
      '<div class="skel-item"><div class="skel-line w40"></div><div class="skel-line w70"></div><div class="skel-line"></div></div>'.repeat(3);
  }

  // ⑤ 滑動收藏（mobile touch swipe-right）
  function addSwipe(el, item) {
    var startX = 0, dx = 0;
    el.addEventListener("touchstart", function(e) {
      startX = e.touches[0].clientX; dx = 0;
    }, {passive: true});
    el.addEventListener("touchmove", function(e) {
      dx = e.touches[0].clientX - startX;
      if (dx > 0) el.style.transform = "translateX(" + Math.min(dx * 0.6, 64) + "px)";
      if (dx > 72) el.classList.add("will-save"); else el.classList.remove("will-save");
    }, {passive: true});
    el.addEventListener("touchend", function() {
      el.style.transform = "";
      el.classList.remove("will-save");
      if (dx > 72) {
        state.starred[idOf(item)] = true;
        save();
        renderNews();
      }
    }, {passive: true});
  }

  const GENERATED = new Date("{{generated_date}}");
  const cutoff12m = new Date(GENERATED);
  cutoff12m.setMonth(cutoff12m.getMonth() - 12);
  const cutoff3m = new Date(GENERATED);
  cutoff3m.setMonth(cutoff3m.getMonth() - 3);
  function isRecent(d) { return !!d && new Date(d) >= cutoff12m; }
  function isRecent3m(d) { return !!d && new Date(d) >= cutoff3m; }
  function isNewLaw(r) { return !!(r.note && r.note.includes("新訂定")); }

  // ── 施行日：已公布、尚未施行的修正
  function daysUntil(iso) { return Math.round((new Date(iso) - new Date(_isoDaysAgo(0))) / 86400000); }
  function effLabel(r) { var n = daysUntil(r.effective); return r.effective + ' 施行' + (n > 0 ? '（剩 ' + n + ' 天）' : ''); }

  // ── 修正草案 ↔ 法規（以草案標題「」內的法規名稱對應）
  var _draftsByLaw = null;
  function draftsOf(name) {
    if (!_draftsByLaw) {
      _draftsByLaw = {};
      DRAFTS.forEach(function(d) {
        var law = _draftLaw(d.title);
        if (law) (_draftsByLaw[law.name] = _draftsByLaw[law.name] || []).push(d);
      });
      Object.keys(_draftsByLaw).forEach(function(k) {
        _draftsByLaw[k].sort(function(a, b) { return (b.publish || '').localeCompare(a.publish || ''); });
      });
    }
    return _draftsByLaw[name] || [];
  }
  // 尚未反映到現行條文的草案：預告中，或預告日晚於法規最新修正日
  function pendingDrafts(r) {
    return draftsOf(r.name).filter(function(d) { return _draftOpen(d) || !r.date || (d.publish || '') > r.date; });
  }
  // withDate：只有最近一筆已公布的草案能確定是哪次修正，才標日期
  function draftStatusHtml(d, r, withDate) {
    if (_draftOpen(d)) {
      var left = daysUntil(d.offline);
      return '<span class="draft-st open">預告中・' + (left > 0 ? '剩 ' + left + ' 天' : '今日截止') + '</span>';
    }
    if (r && r.date && r.date >= (d.publish || ''))
      return '<span class="draft-st done">' + (withDate ? '已於 ' + r.date + ' 修正公布' : '預告後已修正公布') + '</span>';
    return '<span class="draft-st end">預告期結束・尚未公布</span>';
  }

  // ── 職災案例 ↔ 法規（依災害類型對應；抽屜只算主要對應法規＝對應表第一部，避免通用法規對到幾乎所有案例）
  var HAZARD_LAWS = {};
  CASE_HAZARDS.forEach(function(h) { HAZARD_LAWS[h.type] = h.laws; });
  var _casesByLaw = null;
  function casesOf(name) {
    if (!_casesByLaw) {
      _casesByLaw = {};
      NEWS.forEach(function(n) {
        if (n.source_type !== 'case' || !n.hazard) return;
        var main = (HAZARD_LAWS[n.hazard] || [])[0];
        if (main) (_casesByLaw[main] = _casesByLaw[main] || []).push(n);
      });
    }
    return _casesByLaw[name] || [];
  }
  function lawByName(name) { return REGISTRY.find(function(r) { return r.name === name; }); }

  // ─── 事業義務試算 ─────────────────────────────────────────────
  // 判定規則集中在 dutyClassify / dutyUnit / dutyHQ / dutyEvaluate（純函式，便於測試）；畫面只負責收集輸入與呈現結果
  var CLS_LABEL = {1: '第一類事業（顯著風險）', 2: '第二類事業（中度風險）', 3: '第三類事業（低度風險）'};
  var MGMT_LAW = '職業安全衛生管理辦法', HEALTH_LAW = '勞工健康保護規則';
  function _inRange(n, row) { return n >= row[0] && (row[1] === null || n <= row[1]); }
  function _pickRow(rows, n) { for (var i = 0; i < rows.length; i++) if (_inRange(n, rows[i])) return rows[i]; return null; }

  // 行業搜尋：比對附表一名稱、現行名稱（alias）與分類群組
  function dutySearch(q) {
    q = (q || '').trim().toLowerCase();
    if (!q) return [];
    var out = [];
    BUSINESS_CLASSES.forEach(function(b, i) {
      var hit = null;
      if (b.item.toLowerCase().indexOf(q) >= 0) hit = b.item;
      else b.alias.forEach(function(a) { if (!hit && (a.toLowerCase().indexOf(q) >= 0 || q.indexOf(a.toLowerCase()) >= 0)) hit = a; });
      if (!hit && b.group.indexOf(q) >= 0) hit = b.group;
      if (hit) out.push({i: i, b: b, hit: hit});
    });
    return out.slice(0, 10);
  }

  // 分類：主行業＋特定工作場所（特定工作場所只提高、不降低類別）
  function dutyClassify(itemIdx, siteIdxs) {
    var item = itemIdx >= 0 ? BUSINESS_CLASSES[itemIdx] : null;
    var sites = (siteIdxs || []).map(function(i) { return BUSINESS_SITES[i]; });
    if (!item && itemIdx !== -1 && !sites.length) return null;
    var cls = item ? item.cls : 3;
    sites.forEach(function(s) { if (s.cls < cls) cls = s.cls; });
    return {
      cls: cls, item: item, sites: sites,
      construction: (item && item.group === '營造業' && item.cls === cls) || sites.some(function(s) { return s.construction; }),
      manufacturing: !!(item && item.group === '製造業' && cls === 1 && item.cls === 1)
    };
  }

  // 一個事業單位（多地區時為一個據點）依自身勞工人數之義務：§2-1、§3、§3-1、§4、§10、§12-1、§12-2；健康服務另計
  // o: {n, mfgUnit, petro, chem, special, dispersed}
  function dutyUnit(cl, o) {
    var cls = cl.cls, construction = cl.construction, n = +o.n || 0, items = [];
    function add(key, title, status, text, arts, law) { items.push({key: key, title: title, status: status, text: text, law: law || MGMT_LAW, arts: arts}); }
    if (!n) return {items: items, health: null};

    var unitLv1 = cls === 1 && n >= 100 ? '應設直接隸屬雇主之專責一級管理單位' : cls === 2 && n >= 300 ? '應設直接隸屬雇主之一級管理單位' : '';
    add('unit', '職業安全衛生管理單位', unitLv1 ? 'must' : 'no', unitLv1 || '未達設置一級管理單位門檻（第一類 100 人、第二類 300 人以上）', ['2-1']);
    add('committee', '職業安全衛生委員會', unitLv1 ? 'must' : 'no',
      unitLv1 ? '應設委員會：委員 7 人以上、勞工代表占三分之一以上，雇主為主任委員' : '未達應設門檻（同一級管理單位之設置條件）', unitLv1 ? ['10', '11'] : ['10']);

    var tab = OSH_STAFFING.unit.filter(function(u) { return u.cls === cls && (u.construction === undefined || u.construction === construction); })[0];
    var row = _pickRow(tab.rows, n);
    var fullTime = cls === 1 && n >= 100 ? '所置管理人員應為專職，並常駐廠場執行業務' : cls === 2 && n >= 300 ? '管理人員至少一人為專職，並常駐廠場執行業務' : '';
    var staffText = '應置' + row[2] + (construction ? '（營造業之事業單位）' : '') + (fullTime ? '；' + fullTime : '');
    // 附表二附註一：管理師二人以上時，至少一人為職業衛生管理師
    if (/管理師及職業安全衛生管理員各二人/.test(row[2])) staffText += '；管理師二人以上者，其中至少一人應為職業衛生管理師';
    add('staff', '應置職業安全衛生人員', 'must', staffText, ['3']);

    if (cl.manufacturing && +o.mfgUnit >= 100)
      add('mfg', '製造一級單位加置人員', 'must', +o.mfgUnit >= 300 ? '另置甲種業務主管一人，並再至少增置專職職業安全衛生管理員一人' : '另置甲種職業安全衛生業務主管一人', ['3-1']);
    if (construction)
      add('long', '長距離工程', 'cond', '橋樑、道路、隧道或輸配電等距離較長之工程，每十公里內應增置營造業丙種職業安全衛生業務主管一人', ['3-1']);

    if (n < 30)
      add('owner', '雇主兼任業務主管', 'opt', (cls !== 1 && n <= 5)
        ? '雇主或其代理人經丁種職業安全衛生業務主管教育訓練合格，得擔任業務主管'
        : '雇主或其代理人經職業安全衛生業務主管安全衛生教育訓練合格，得擔任業務主管', ['4']);

    add('plan', '風險評估與職業安全衛生管理計畫', 'must',
      '工作前實施風險評估；訂定職業安全衛生管理計畫' + (n < 30 ? '（未滿 30 人得以安全衛生管理執行紀錄或文件代替）' : '') +
      (n >= 100 ? '；另應訂定職業安全衛生管理規章' : '') + '。執行紀錄保存三年', ['12-1']);

    var sysWhy = [];
    if (cls === 1 && n >= 200) sysWhy.push('第一類 200 人以上');
    if (cls === 2 && n >= 500) sysWhy.push('第二類 500 人以上');
    if (o.petro) sysWhy.push('有石油裂解之石化工業工作場所');
    if (o.chem) sysWhy.push('危害性化學品達規定量');
    add('system', '職業安全衛生管理系統（CNS 45001）', sysWhy.length ? 'must' : 'no',
      sysWhy.length ? '因' + sysWhy.join('、') + '，應建置管理系統，並建立變更管理、採購管理、承攬管理及緊急應變程序'
                    : '未達強制建置門檻（第一類 200 人、第二類 500 人以上，或石化裂解、危化品達規定量）', sysWhy.length ? ['12-2', '12-3', '12-4', '12-5', '12-6'] : ['12-2']);
    if (cls === 1 && unitLv1)
      add('exempt', '專責、專職之例外', 'opt', '已實施管理系統且績效經中央主管機關審查通過者，得不受一級管理單位應為專責、業務主管應為專職之限制', ['6-1']);

    return {items: items, health: dutyHealth(cls, n, +o.special || 0, !!o.dispersed),
            unitLv1: !!unitLv1, system: sysWhy.length > 0, staff: row[2]};
  }

  // 總機構（綜理全事業）之義務：§6 第2項、附表二之一（人數依 §3-2 第2項加總各地區）、§5-1、§10
  function dutyHQ(cl, total) {
    var cls = cl.cls, items = [];
    function add(key, title, status, text, arts) { items.push({key: key, title: title, status: status, text: text, law: MGMT_LAW, arts: arts}); }
    var hqUnit = cls === 1 && total >= 500 ? '應設直接隸屬雇主之專責一級管理單位' : cls === 2 && total >= 500 ? '應設直接隸屬雇主之一級管理單位' : cls === 3 && total >= 3000 ? '應設管理單位' : '';
    add('hq', '綜理全事業之管理單位', hqUnit ? 'must' : 'no',
      hqUnit ? hqUnit + '（得設於總機構或其地區事業單位），並依第 5-1 條辦理全事業安全衛生管理事項'
             : '全事業 ' + total + ' 人，未達另設門檻（第一、二類 500 人、第三類 3,000 人以上）；各據點仍應依自身人數辦理', hqUnit ? ['6', '5-1'] : ['6']);
    if (hqUnit) {
      var hqTab = OSH_STAFFING.hq.filter(function(h) { return h.cls === cls; })[0], hqStaff = _pickRow(hqTab.rows, total);
      add('hqstaff', '綜理全事業之管理人員', 'must', '應置' + (hqStaff ? hqStaff[2] : '管理人員') + '；應為專職' + (cls === 1 ? '' : '，但業務主管不在此限') + '（附表二之一）', ['6']);
    }
    add('hqcommittee', '全事業職業安全衛生委員會', hqUnit ? 'must' : 'no',
      hqUnit ? '應設委員會：委員 7 人以上、勞工代表占三分之一以上，雇主為主任委員' : '未達應設門檻（同總機構管理單位之設置條件）', hqUnit ? ['10', '11'] : ['10']);
    if (cls === 1 && hqUnit)
      add('hqexempt', '專責、專職之例外', 'opt', '總機構已實施管理系統且績效經中央主管機關審查通過者，得不受一級管理單位應為專責、業務主管應為專職之限制', ['6-1']);
    return {items: items, hqUnit: !!hqUnit, total: total};
  }

  // 單一：{item, sites, n, mfgUnit, petro, chem, special, dispersed}
  // 多地區：{mode:'multi', item, sites, branches:[{name, n, item(''＝沿用主分類), special, mfgUnit, petro, chem}]}
  function dutyEvaluate(inp) {
    var cl = dutyClassify(inp.item, inp.sites);
    if (!cl) return null;
    var res = Object.assign({mode: inp.mode === 'multi' ? 'multi' : 'single'}, cl);
    if (res.mode === 'single') {
      var u = dutyUnit(cl, inp);
      res.items = u.items; res.health = u.health;
      return res;
    }
    var total = 0;
    res.branches = (inp.branches || []).map(function(b, i) {
      var own = b.item !== '' && b.item !== null && b.item !== undefined;
      var bcl = own ? dutyClassify(+b.item, []) : cl;
      var n = +b.n || 0;
      total += n;
      // 據點分散於不同地區，健康服務可適用第 13 條健康管理方案
      var u = dutyUnit(bcl, {n: n, mfgUnit: b.mfgUnit, petro: b.petro, chem: b.chem, special: b.special, dispersed: true});
      return {name: b.name || '據點 ' + (i + 1), n: n, cl: bcl, own: own, unit: u};
    });
    res.total = total;
    res.hq = total ? dutyHQ(cl, total) : null;
    return res;
  }

  // 勞工健康服務（每一版規則各算一次；未施行者前端以預覽呈現）
  function dutyHealth(cls, n, special, dispersed) {
    var today = _isoDaysAgo(0);
    return HEALTH_RULES.filter(function(R) { return !R.until || R.until >= today; }).map(function(R) {
      var out = {effective: R.effective, until: R.until, version: R.version_label, law: R.law, lines: [], arts: []};
      function line(label, text) { out.lines.push({label: label, text: text}); }
      var big = n >= 300 || special >= 50;
      if (big) {
        out.arts = ['3'];
        var docRow = _pickRow(R.doctor[String(cls)], n), sp = special >= 50 ? _pickRow(R.doctor_special, special) : null;
        if (docRow) {
          var extra = n > 6000 ? Math.floor((n - 6000) / 1000) * R.doctor_over6000_per1000[String(cls)] : 0;
          line('醫師臨場服務', docRow[2] + (extra ? '，另依超過 6,000 人部分每 1,000 人增加 ' + R.doctor_over6000_per1000[String(cls)] + ' 次/月（共增 ' + extra + ' 次/月）' : ''));
        }
        if (sp) line('特別危害健康作業', sp[2] + (docRow ? '（與上列依勞工人數之頻率如何併計，建議洽詢主管機關）' : ''));
        var col = special >= 300 ? 2 : special >= 100 ? 1 : 0, nr = _pickRow(R.nurse, n), nurses = nr ? nr[2][col] : 0;
        if (n > 6000) nurses += Math.floor((n - 6000) / 6000);
        line('護理人員', nurses ? '僱用 ' + nurses + ' 人' + (nurses >= 3 ? '（得置護理主管一人）' : '') : '附表三未規定');
        line('每次臨場服務', '醫師至少 3 小時');
      } else if (n >= 50) {
        out.arts = ['4'];
        if (n <= 99) {
          if (special >= 1) { line('醫師臨場服務', R.small.special_50_99[0]); line('護理人員臨場服務', R.small.special_50_99[1]); }
          else line('臨場服務', '50–99 人且無特別危害健康作業者，附表四未列臨場服務頻率');
        } else {
          var sr = _pickRow(R.small[String(cls)], n);
          if (sr) { line('醫師臨場服務', sr[2]); line('護理人員臨場服務', sr[3]); }
        }
        line('每次臨場服務', '至少 2 小時，每日不得超過 2 場次；每年會同職安人員現場訪視 1 次');
      } else {
        line('勞工健康服務', '勞工人數未滿 50 人，未達應辦理臨場健康服務之規模');
      }
      // 第13條健康管理方案：第二、三類、工作場所分散；是否限「未具特別危害健康作業」依各版規則參數
      // （附表七備註：50–99 人且未具特別危害健康作業者不適用）
      var art13ok = cls !== 1 && dispersed && n >= 50 && (!R.art13_requires_no_special || special === 0) && !(n <= 99 && special === 0);
      if (art13ok) {
        var a = _pickRow(R.art13, n);
        if (a) {
          out.arts.push('13');
          out.alt = '可改訂勞工健康管理方案（第 13 條）：醫師 ' + a[2] + '、護理人員 ' + a[3] + (n >= 3000 ? '，並另僱護理人員一人綜理健康服務' : '');
        }
      }
      return out;
    });
  }

  // ── 畫面
  function _newBranch(name) { return {name: name, n: '', item: '', special: '', mfgUnit: '', petro: false, chem: false}; }
  var dutyState = {item: null, sites: [], mode: 'single', n: '', mfgUnit: '', petro: false, chem: false, special: '', dispersed: false,
                   branches: [_newBranch('總機構'), _newBranch('分部 1')]};
  try { Object.assign(dutyState, JSON.parse(localStorage.getItem('osh_duty') || '{}')); } catch (e) {}
  // 舊版只有「設有總機構」勾選＋全事業人數：轉成多地區模式，原本的人數當第一個據點
  if (dutyState.hasHQ) {
    dutyState.mode = 'multi';
    if (dutyState.n && !dutyState.branches[0].n) dutyState.branches[0].n = dutyState.n;
    delete dutyState.hasHQ; delete dutyState.total;
  }
  function _dutySave() { try { localStorage.setItem('osh_duty', JSON.stringify(dutyState)); } catch (e) {} }
  // 連續多條（如 §12-2～12-6）只連第一條並標示範圍，避免一排連結擠掉內文
  function _artLinks(law, arts) {
    return arts.length > 2 ? _artLink(law, arts[0]) + '<span class="duty-range">～' + arts[arts.length - 1] + '</span>' : arts.map(function(a) { return _artLink(law, a); }).join('');
  }
  function _artLink(law, no) { return '<button type="button" class="law-link" data-dlaw="' + law + '">' + law.replace('職業安全衛生', '職安') + ' §' + no + '</button>'; }
  function _clsBadge(cls) { return '<span class="badge ' + ['', 'badge-red', 'badge-yellow', 'badge-gray'][cls] + '">第' + '一二三'[cls - 1] + '類</span>'; }

  // 據點行業下拉：依類別分組
  var _branchItemOptions = (function() {
    var html = '<option value="">沿用主分類</option>';
    [1, 2, 3].forEach(function(c) {
      html += '<optgroup label="' + CLS_LABEL[c] + '">';
      BUSINESS_CLASSES.forEach(function(b, i) { if (b.cls === c) html += '<option value="' + i + '">' + b.group + '｜' + b.item + '</option>'; });
      if (c === 3) html += '<option value="-1">其他（未列於第一、二類）</option>';
      html += '</optgroup>';
    });
    return html;
  })();

  function renderDutyBranches() {
    var box = document.getElementById('dutyBranches');
    box.innerHTML = dutyState.branches.map(function(b, i) {
      var v = function(k) { return b[k] === undefined || b[k] === null ? '' : String(b[k]).replace(/"/g, '&quot;'); };
      return '<div class="duty-branch" data-b="' + i + '">' +
        '<div class="duty-branch-row">' +
          '<input class="duty-input" data-f="name" value="' + v('name') + '" placeholder="據點名稱" aria-label="據點名稱">' +
          '<input class="duty-input" data-f="n" type="number" min="0" inputmode="numeric" value="' + v('n') + '" placeholder="人數" aria-label="勞工人數">' +
          '<button type="button" class="icon-btn" data-del title="刪除據點" aria-label="刪除據點"' + (dutyState.branches.length <= 1 ? ' disabled' : '') + '><i data-ic="trash" aria-hidden="true"></i></button>' +
        '</div>' +
        '<details class="duty-branch-more"><summary>行業與其他條件</summary>' +
          '<label class="duty-label">行業（與主分類不同時再選）</label>' +
          '<select class="duty-input" data-f="item">' + _branchItemOptions + '</select>' +
          '<label class="duty-label">從事特別危害健康作業之勞工人數</label>' +
          '<input class="duty-input" data-f="special" type="number" min="0" inputmode="numeric" value="' + v('special') + '" placeholder="0">' +
          '<label class="duty-label">所屬製造一級單位勞工人數（第一類製造業，最大者）</label>' +
          '<input class="duty-input" data-f="mfgUnit" type="number" min="0" inputmode="numeric" value="' + v('mfgUnit') + '">' +
          '<label class="duty-check"><input type="checkbox" data-f="petro"' + (b.petro ? ' checked' : '') + '> 有從事石油裂解之石化工業工作場所</label>' +
          '<label class="duty-check"><input type="checkbox" data-f="chem"' + (b.chem ? ' checked' : '') + '> 危害性化學品達中央主管機關規定量以上</label>' +
        '</details></div>';
    }).join('');
    box.querySelectorAll('select[data-f="item"]').forEach(function(s, i) { s.value = dutyState.branches[i].item === null ? '' : String(dutyState.branches[i].item); });
  }

  function renderDutyForm() {
    var siteBox = document.getElementById('dutySites');
    siteBox.innerHTML = BUSINESS_SITES.map(function(s, i) {
      return '<label class="duty-check"><input type="checkbox" data-site="' + i + '"' + (dutyState.sites.indexOf(i) >= 0 ? ' checked' : '') + '> ' +
        '<span>' + _clsBadge(s.cls) + ' ' + s.text + '</span></label>';
    }).join('');
    ['n:dutyWorkers', 'mfgUnit:dutyMfgUnit', 'special:dutySpecial'].forEach(function(p) {
      var k = p.split(':')[0], el = document.getElementById(p.split(':')[1]);
      el.value = dutyState[k];
      el.oninput = function() { dutyState[k] = el.value; _dutySave(); renderDutyResult(); };
    });
    ['petro:dutyPetro', 'chem:dutyChem', 'dispersed:dutyDispersed'].forEach(function(p) {
      var k = p.split(':')[0], el = document.getElementById(p.split(':')[1]);
      el.checked = !!dutyState[k];
      el.onchange = function() { dutyState[k] = el.checked; _dutySave(); renderDutyResult(); };
    });
    siteBox.onchange = function(e) {
      var i = +e.target.dataset.site;
      dutyState.sites = dutyState.sites.filter(function(x) { return x !== i; });
      if (e.target.checked) dutyState.sites.push(i);
      _dutySave(); renderDutyResult();
    };
    // 事業型態切換
    document.querySelectorAll('[data-dmode]').forEach(function(b) {
      b.onclick = function() { dutyState.mode = b.dataset.dmode; _dutySave(); renderDutyResult(); };
    });
    // 據點清單：輸入只更新結果，不重畫清單（避免游標跳掉）
    var bbox = document.getElementById('dutyBranches');
    function onBranchField(e) {
      var row = e.target.closest('[data-b]'), f = e.target.dataset.f;
      if (!row || !f) return;
      dutyState.branches[+row.dataset.b][f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      _dutySave(); renderDutyResult();
    }
    bbox.oninput = onBranchField;
    bbox.onchange = onBranchField;
    bbox.onclick = function(e) {
      var del = e.target.closest('[data-del]');
      if (!del || dutyState.branches.length <= 1) return;
      dutyState.branches.splice(+del.closest('[data-b]').dataset.b, 1);
      _dutySave(); renderDutyBranches(); renderDutyResult();
    };
    document.getElementById('dutyAddBranch').onclick = function() {
      dutyState.branches.push(_newBranch('分部 ' + dutyState.branches.length));
      _dutySave(); renderDutyBranches(); renderDutyResult();
      var rows = bbox.querySelectorAll('[data-f="name"]'); rows[rows.length - 1].focus();
    };
    renderDutyBranches();
    var q = document.getElementById('dutyIndustry'), sug = document.getElementById('dutySuggest');
    q.oninput = function() {
      var hits = dutySearch(q.value);
      sug.innerHTML = q.value.trim() ? hits.map(function(h) {
        return '<button type="button" class="duty-opt" data-i="' + h.i + '">' + _clsBadge(h.b.cls) +
          '<span class="duty-opt-name">' + h.b.item + (h.hit !== h.b.item ? '<small>符合「' + h.hit + '」</small>' : '') + '</span><small class="duty-opt-ref">' + h.b.ref + '</small></button>';
      }).join('') + '<button type="button" class="duty-opt" data-i="-1"><span class="badge badge-gray">第三類</span><span class="duty-opt-name">找不到我的行業<small>未列於第一、二類者推定為第三類</small></span></button>' : '';
    };
    sug.onclick = function(e) {
      var b = e.target.closest('.duty-opt'); if (!b) return;
      dutyState.item = +b.dataset.i; _dutySave();
      q.value = ''; sug.innerHTML = ''; renderDutyResult();
    };
    renderDutyResult();
  }

  var DUTY_ST = {must: ['應辦理', 'badge-red'], cond: ['視情況', 'badge-yellow'], opt: ['得適用', 'badge-blue'], no: ['不適用', 'badge-gray']};
  function _dutyListHtml(items) {
    return '<div class="duty-list">' + items.map(function(x) {
      return '<div class="duty-item duty-st-' + x.status + '"><div class="duty-item-head"><span class="badge ' + DUTY_ST[x.status][1] + '">' + ic('duty-' + x.status) + ' ' + DUTY_ST[x.status][0] + '</span><b>' + x.title + '</b>' +
        '<span class="duty-arts">' + _artLinks(x.law, x.arts) + '</span></div><div class="duty-item-text">' + x.text + '</div></div>';
    }).join('') + '</div>';
  }
  // 頻率換算成「次/年」再比較，避免「4 次/年」與「1 次/3 個月」這類寫法不同被誤判為異動
  function _normFreq(s) {
    return String(s || '').replace(/(\d+)\s*次\s*\/\s*(?:(\d+)\s*個月|年|月)/g, function(m, n, mon) {
      var per = /年$/.test(m) ? 1 : mon ? 12 / +mon : 12;
      return '⟨' + (+n * per) + '/年⟩';
    });
  }
  function _dutyHealthHtml(list) {
    var today = _isoDaysAgo(0);
    var cur = (list || []).filter(function(h) { return !(h.effective > today); })[0];
    return (list || []).map(function(h) {
      var future = h.effective > today;
      var curLine = function(label) { var l = cur && cur.lines.find(function(x) { return x.label === label; }); return l ? l.text : null; };
      var changed = function(l) { return future && cur && _normFreq(curLine(l.label)) !== _normFreq(l.text); };
      var altChanged = future && cur && _normFreq(cur.alt) !== _normFreq(h.alt);
      var anyChange = future && cur && (h.lines.some(changed) || altChanged || h.lines.length !== cur.lines.length);
      return '<div class="duty-health' + (future ? ' is-preview' : '') + '"><div class="duty-health-head"><b>勞工健康服務人力配置</b>' +
        (future ? '<span class="badge badge-red">' + h.effective + ' 施行（預覽）</span>'
                : '<span class="badge badge-green">現行' + (h.until ? '・適用至 ' + h.until : '') + '</span>') +
        '<span class="duty-arts">' + _artLinks(h.law, h.arts) + '</span></div>' +
        '<div class="duty-hint">' + _escHtml(h.version || '') + (future ? (cur ? (anyChange ? '：標「異動」者與現行規定不同' : '：試算結果與現行規定相同') : '') : '') + '</div>' +
        '<dl class="duty-dl">' + h.lines.map(function(l) {
          var c = changed(l);
          return '<dt>' + l.label + '</dt><dd' + (c ? ' class="is-changed"' : '') + '>' + l.text + (c ? ' <span class="badge badge-yellow">異動</span>' : '') + '</dd>';
        }).join('') + '</dl>' +
        (h.alt ? '<div class="duty-alt' + (altChanged ? ' is-changed' : '') + '"><i data-ic="exchange" aria-hidden="true"></i>' + h.alt +
          (altChanged ? ' <span class="badge badge-yellow">異動</span>' : '') + '</div>'
               : (altChanged ? '<div class="duty-alt is-changed"><i data-ic="ban" aria-hidden="true"></i>不得改訂勞工健康管理方案（第 13 條適用條件變更） <span class="badge badge-yellow">異動</span></div>' : '')) +
        '</div>';
    }).join('');
  }

  function renderDutyResult() {
    var multi = dutyState.mode === 'multi';
    document.querySelectorAll('[data-dmode]').forEach(function(b) { b.classList.toggle('active', b.dataset.dmode === dutyState.mode); });
    document.getElementById('dutySingleBox').hidden = multi;
    document.getElementById('dutyMultiBox').hidden = !multi;
    document.getElementById('dutyOtherCard').hidden = multi;
    var picked = document.getElementById('dutyPicked'), box = document.getElementById('dutyResult');
    var it = dutyState.item >= 0 && dutyState.item !== null ? BUSINESS_CLASSES[dutyState.item] : null;
    picked.innerHTML = it ? '<div class="duty-chosen"><b>' + it.item + '</b><small>' + it.group + '・' + it.ref + '</small><button type="button" class="art-copy-btn" id="dutyClear">更換</button></div>'
      : dutyState.item === -1 ? '<div class="duty-chosen"><b>未列於第一、二類之行業</b><small>推定為第三類</small><button type="button" class="art-copy-btn" id="dutyClear">更換</button></div>' : '';
    var clr = document.getElementById('dutyClear');
    if (clr) clr.onclick = function() { dutyState.item = null; _dutySave(); renderDutyResult(); document.getElementById('dutyIndustry').focus(); };
    var r = dutyEvaluate(dutyState);
    document.getElementById('dutyMfgBox').hidden = !(r && r.manufacturing);
    document.getElementById('dutyTotalLine').innerHTML = multi
      ? '全事業勞工總人數：<b>' + (r ? r.total : dutyState.branches.reduce(function(s, b) { return s + (+b.n || 0); }, 0)) + '</b> 人（各據點加總）' : '';
    if (!r) { box.innerHTML = '<div class="empty-state"><i class="icon" data-ic="nav-duty" aria-hidden="true"></i><p>先在左側搜尋並選擇行業，或勾選特定工作場所。</p></div>'; return; }

    var why = [];
    if (r.item) why.push(r.item.ref + '「' + r.item.item + '」');
    else if (dutyState.item === -1) why.push('附表一第一、二類未列，推定第三類');
    r.sites.forEach(function(s) { why.push(s.ref + '「' + s.text + '」'); });
    var html = '<div class="duty-class duty-class-' + r.cls + '"><div class="duty-class-label">事業分類' + (multi ? '（總機構層級依此分類）' : '') + '</div><div class="duty-class-name">' + CLS_LABEL[r.cls] +
      (r.construction ? '<span class="badge badge-gray">營造業</span>' : '') + '</div><div class="duty-class-why">依據：' + why.join('；') + '　' + _artLink(MGMT_LAW, '2') + '</div></div>';
    if (ATTACH_CHECK.changed && ATTACH_CHECK.changed.length)
      html += '<div class="eff-notice"><i data-ic="penalty" aria-hidden="true"></i><div><b>官方附表已更新，試算資料待核對</b><div>' +
        ATTACH_CHECK.changed.map(function(c) { return c.law + c.table; }).join('、') + '（' + ATTACH_CHECK.checked + ' 偵測），結果可能與現行附表不符。</div></div></div>';
    var mg = lawByName(MGMT_LAW);
    if (mg && mg.effective) html += '<div class="eff-notice"><i data-ic="upcoming" aria-hidden="true"></i><div><b>' + MGMT_LAW + '有修正將於 ' + mg.effective + ' 施行</b><div>以下依目前公布之最新條文試算（預覽）。</div></div></div>';

    if (!multi) {
      if (!+dutyState.n) { box.innerHTML = html + '<div class="duty-hint">輸入勞工人數後即可試算應辦義務。</div>'; _bindDutyLinks(box); return; }
      html += _dutyListHtml(r.items) + _dutyHealthHtml(r.health);
    } else {
      if (!r.total) { box.innerHTML = html + '<div class="duty-hint">在左側輸入各據點勞工人數後即可試算。</div>'; _bindDutyLinks(box); return; }
      html += '<h3 class="duty-sec">全事業（總機構）<small>' + r.branches.length + ' 個據點，共 ' + r.total + ' 人</small></h3>' + _dutyListHtml(r.hq.items);
      html += '<h3 class="duty-sec">各據點<small>依各自勞工人數辦理（第 6 條第 1 項）；點開查看完整義務</small></h3><div class="duty-branch-list">';
      r.branches.forEach(function(b) {
        var u = b.unit, has = !!b.n;
        var chip = function(on, label) { return '<span class="duty-chip' + (on ? ' on' : '') + '">' + (on ? ic('check') : ic('duty-no')) + ' ' + label + '</span>'; };
        html += '<details class="duty-branch-res"><summary>' +
          '<span class="duty-branch-name">' + _escHtml(b.name) + '</span><span class="duty-branch-n">' + (has ? b.n + ' 人' : '未填人數') + '</span>' + _clsBadge(b.cl.cls) +
          (b.own ? '<span class="duty-chip">另選行業：' + (b.cl.item ? b.cl.item.item : '其他') + '</span>' : '') +
          (has ? chip(u.unitLv1, '一級管理單位') + chip(u.unitLv1, '委員會') + chip(u.system, '管理系統') + '<span class="duty-branch-staff">' + u.staff + '</span>' : '') +
          '</summary>' + (has ? _dutyListHtml(u.items) + _dutyHealthHtml(u.health) : '<div class="duty-hint">輸入人數後試算。</div>') + '</details>';
      });
      html += '</div><div class="duty-notes"><b>需留意的認定問題</b><ul>' +
        '<li>據點行業與事業主要經濟活動不同時，據點依自選行業分類、總機構依主分類試算；實際認定有疑義請洽轄區勞動檢查機構。</li>' +
        '<li>管理系統（第 12-2 條）之勞工人數門檻係依各據點人數判斷；全事業是否合併計算，條文未明，建議確認。</li>' +
        '<li>「不同地區」未有明確定義（例如同一縣市內的多個廠區），請依主管機關認定。</li></ul></div>';
    }
    html += '<p class="duty-disclaimer">本試算依附表一、危害風險第二類及第三類參考事業一覽表與相關條文整理，僅供參考；事業分類及義務之認定，以轄區勞動檢查機構為準。</p>';
    box.innerHTML = html;
    _bindDutyLinks(box);
  }
  function _bindDutyLinks(box) {
    box.querySelectorAll('[data-dlaw]').forEach(function(b) {
      b.onclick = function() { var law = lawByName(b.dataset.dlaw); if (law) openDrawer(law); };
    });
  }

  // ── 條文新舊對照
  // LAW_DIFFS 只有摘要（筆數）；完整對照在 law_diffs.json，需要時才載入
  var LAW_DIFF_FULL = null, _diffWaiters = [], _diffLoading = false;
  function ensureLawDiffs(cb) {
    if (LAW_DIFF_FULL) { if (cb) cb(true); return; }
    if (cb) _diffWaiters.push(cb);
    if (_diffLoading) return;
    _diffLoading = true;
    var done = function(ok) { _diffLoading = false; var w = _diffWaiters; _diffWaiters = []; w.forEach(function(f) { f(ok); }); };
    fetch('law_diffs.json').then(function(res) { if (!res.ok) throw new Error(res.status); return res.json(); })
      .then(function(d) { LAW_DIFF_FULL = d; done(true); })
      .catch(function() { done(false); });
  }
  var DIFF_LOAD_FAIL = '條文對照無法載入（直接開啟本機檔案時不支援，請由觀測站網址開啟）。';
  function lawChanges(r) { var d = LAW_DIFF_FULL && LAW_DIFF_FULL[r.name]; return (d && d.changes) || []; }
  function lawDiffCount(r) { var d = LAW_DIFFS[r.name]; return d ? d.n : 0; }
  function _chgCountChips(changes) {
    var n = {mod:0, add:0, del:0};
    changes.forEach(function(c) { n[c.type]++; });
    return _chgCountChipsN(n);
  }
  function _chgCountChipsN(n) {
    var chips = [];
    if (n.mod) chips.push('<span class="chg-chip chg-modified">修正 ' + n.mod + ' 條</span>');
    if (n.add) chips.push('<span class="chg-chip chg-added">增訂 ' + n.add + ' 條</span>');
    if (n.del) chips.push('<span class="chg-chip chg-deleted">刪除 ' + n.del + ' 條</span>');
    return chips.join('');
  }

  function _chgSummary(r) {
    var d = LAW_DIFFS[r.name];
    if (d && d.n) return _chgCountChipsN(d.counts);
    var lr = r.latest_revision;
    if (!lr) return '';
    if (lr.is_full) return '<span class="chg-chip chg-modified">全文修正</span>';
    var chips = [];
    if (lr.modified && lr.modified.length)
      chips.push('<span class="chg-chip chg-modified">修正 ' + lr.modified.length + ' 條</span>');
    if (lr.added && lr.added.length)
      chips.push('<span class="chg-chip chg-added">增訂 ' + lr.added.length + ' 條</span>');
    if (lr.deleted && lr.deleted.length)
      chips.push('<span class="chg-chip chg-deleted">刪除 ' + lr.deleted.length + ' 條</span>');
    return chips.join('');
  }

  function renderNews() {
    try { _renderNews(); } catch(e) {
      const list = document.getElementById("newsList");
      if (list) list.innerHTML = '<div class="empty-state"><p style="color:red">JS錯誤：' + e.message + '</p></div>';
    }
  }
  // 職災案例的災害類型統計列（點選可篩選）
  function renderHazardBar() {
    var bar = document.getElementById('hazardBar');
    var cases = NEWS.filter(function(n) { return n.source_type === 'case'; });
    if (!srcTypeFilter.has('case') || !cases.length) { bar.innerHTML = ''; hazardFilter = ''; caseLawFilter = ''; return; }
    var cnt = {};
    cases.forEach(function(n) { var h = n.hazard || '其他'; cnt[h] = (cnt[h] || 0) + 1; });
    var types = Object.keys(cnt).sort(function(a, b) { return cnt[b] - cnt[a]; });
    var html = '<span class="src-filter-label">職災類型：</span>' +
      '<button class="cat-btn' + (!hazardFilter ? ' active' : '') + '" data-hazard="">全部 ' + cases.length + '</button>' +
      types.map(function(h) {
        return '<button class="cat-btn' + (hazardFilter === h ? ' active' : '') + '" data-hazard="' + h + '">' + h + ' ' + cnt[h] + '</button>';
      }).join('');
    if (caseLawFilter) html += '<button class="cat-btn active" data-clearlaw="1">法規：' + caseLawFilter + ' ' + ic('close') + '</button>';
    bar.innerHTML = html;
    bar.querySelectorAll('[data-hazard]').forEach(function(b) {
      b.onclick = function() { hazardFilter = b.dataset.hazard; renderNews(); };
    });
    var cl = bar.querySelector('[data-clearlaw]');
    if (cl) cl.onclick = function() { caseLawFilter = ''; renderNews(); };
  }
  // 從法規抽屜跳到「最新動態」並只看與該法規相關的職災案例
  function showCasesForLaw(name) {
    switchTab('news');
    if (!srcTypeFilter.has('case')) {
      srcTypeFilter.add('case');
      var b = document.querySelector('[data-srctype="case"]'); if (b) b.classList.add('active');
    }
    hazardFilter = ''; caseLawFilter = name;
    var all = document.querySelector('[data-filter="all"]');
    if (all) all.click(); else renderNews();
  }
  function _renderNews() {
    saveUiPrefs();
    renderHazardBar();
    const q = document.getElementById("newsSearch").value.trim();
    const qRe = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'g') : null;
    function hl(text) {
      return qRe ? text.replace(qRe,'<mark>$&</mark>') : text;
    }
    const filtered = NEWS.filter(item => {
      const id = idOf(item);
      if (newsFilter === "unread" && state.read[id]) return false;
      if (newsFilter === "readlater" && !state.readLater[id]) return false;
      if (newsFilter === "starred") {
        if (currentBoard !== null) {
          var board = state.boards.find(function(b) { return b.id === currentBoard; });
          if (!board || board.items.indexOf(id) < 0) return false;
        } else {
          if (!state.starred[id]) return false;
        }
      }
      if (state.mutedKeywords && state.mutedKeywords.length) {
        if (state.mutedKeywords.some(function(kw) { return item.title.includes(kw); })) return false;
      }
      if (!srcTypeFilter.has(item.source_type || "news")) return false;
      if (hazardFilter && item.hazard !== hazardFilter) return false;
      if (caseLawFilter && (HAZARD_LAWS[item.hazard] || [])[0] !== caseLawFilter) return false;
      if (q && !item.title.includes(q)) return false;
      return true;
    });
    const list = document.getElementById("newsList");
    if (!filtered.length) {
      const msg = NEWS.length
        ? "沒有符合篩選條件的新聞。"
        : "目前尚無職安相關新聞資料。<br>可能是來源回應異常或 robots.txt 限制，請重新執行 osh_dashboard.py。";
      list.innerHTML = '<div class="empty-state">' + ic(NEWS.length ? 'empty-search' : 'empty-inbox', 'icon') + '<p>' + msg + '</p></div>';
      return;
    }
    list.innerHTML = "";
    filtered.forEach(item => {
      const id = idOf(item);
      const el = document.createElement("div");
      el.className = "item" + (state.read[id] ? " read" : "");
      el.dataset.id = id;
      const also = (item.also_in && item.also_in.length)
        ? '<div class="also">同時見於：' + item.also_in.join("、") + '</div>' : "";
      const rlLabel = ic('pin') + (state.readLater[id] ? " 已加入" : " 稍後閱讀");
      const rlCls = state.readLater[id] ? " on" : "";
      const srcTypeLabelMap = {news:"新聞稿", notice:"公告", event:"活動", case:"職災案例"};
      const srcTypeCls = "src-type-" + (item.source_type || "news");
      const srcTypeBadge = '<span class="src-type-badge ' + srcTypeCls + '">' + (srcTypeLabelMap[item.source_type] || "新聞稿") + '</span>';
      el.innerHTML =
        '<div class="swipe-save-hint">' + ic('star-on') + '</div>' +
        '<div class="row"><span class="src">' + item.org + ' · ' + item.source + srcTypeBadge + '</span><span class="date">' + item.date + '</span></div>' +
        '<h3 data-date="' + item.date + '"><a href="' + item.link + '" target="_blank" rel="noopener">' + hl(item.title) + '</a></h3>' +
        (item.source_type === 'case' && item.hazard ? '<div class="case-meta"><span class="badge badge-red">' + item.hazard + '</span>' +
          ((HAZARD_LAWS[item.hazard] || []).filter(lawByName).length ? '<span class="case-laws">相關法規：' +
            (HAZARD_LAWS[item.hazard] || []).filter(lawByName).map(function(l) {
              return '<button type="button" class="law-link" data-openlaw="' + l + '">' + l + '</button>';
            }).join('、') + '</span>' : '') + '</div>' : '') +
        also +
        '<div class="actions" style="position:relative">' +
          '<button data-act="read">' + (state.read[id] ? "已讀" : "標為已讀") + '</button>' +
          '<button data-act="star" class="' + (state.starred[id] ? "on" : "") + '">' + (state.starred[id] ? ic('star-on') + " 已收藏" : ic('star') + " 收藏") + '</button>' +
          '<button data-act="rl" class="' + rlCls + '">' + rlLabel + '</button>' +
          '<button data-act="board">版板 ▾</button>' +
          '<button data-act="share">分享</button>' +
        '</div>';
      el.querySelector('[data-act="read"]').onclick = () => { state.read[id] = !state.read[id]; save(); renderNews(); };
      el.querySelector('[data-act="star"]').onclick = () => { state.starred[id] = !state.starred[id]; save(); renderNews(); };
      el.querySelector('[data-act="rl"]').onclick = () => {
        if (state.readLater[id]) delete state.readLater[id]; else state.readLater[id] = true;
        save(); renderNews();
      };
      el.querySelector('[data-act="board"]').onclick = function(e) { showBoardDropdown(e.currentTarget, item); };
      el.querySelector('[data-act="share"]').onclick = function() { shareItem(item); };
      el.querySelectorAll('[data-openlaw]').forEach(function(b) {
        b.onclick = function() { var law = lawByName(b.dataset.openlaw); if (law) openDrawer(law); };
      });
      setupLongPress(el, item);
      addSwipe(el, item);
      list.appendChild(el);
    });
    if (state.autoMarkRead) setupAutoMark();
  }

  // ⑦ Boards 版板管理
  function renderBoardArea() {
    var area = document.getElementById('board-area');
    var pills = document.getElementById('board-pills');
    area.style.display = (newsFilter === 'starred') ? '' : 'none';
    pills.innerHTML = '';
    var allPill = document.createElement('button');
    allPill.className = 'board-pill' + (currentBoard === null ? ' active' : '');
    allPill.textContent = '全部收藏';
    allPill.onclick = function() { currentBoard = null; renderBoardArea(); renderNews(); };
    pills.appendChild(allPill);
    state.boards.forEach(function(board) {
      var wrap = document.createElement('span');
      wrap.className = 'board-pill-wrap';
      var pill = document.createElement('button');
      pill.className = 'board-pill' + (currentBoard === board.id ? ' active' : '');
      pill.textContent = board.name + ' (' + board.items.length + ')';
      pill.onclick = function() { currentBoard = board.id; renderBoardArea(); renderNews(); };
      var del = document.createElement('button');
      del.className = 'board-del';
      del.textContent = '×';
      del.title = '刪除版板';
      del.onclick = function(e) {
        e.stopPropagation();
        if (!confirm('刪除版板「' + board.name + '」？')) return;
        state.boards = state.boards.filter(function(b) { return b.id !== board.id; });
        if (currentBoard === board.id) currentBoard = null;
        save(); renderBoardArea(); renderNews();
      };
      wrap.appendChild(pill); wrap.appendChild(del);
      pills.appendChild(wrap);
    });
    var addBtn = document.createElement('button');
    addBtn.className = 'board-add-btn';
    addBtn.textContent = '＋ 新增版板';
    addBtn.onclick = function() {
      var name = prompt('版板名稱：');
      if (!name || !name.trim()) return;
      state.boards.push({id:'b_'+Date.now(), name:name.trim(), items:[]});
      save(); renderBoardArea();
    };
    pills.appendChild(addBtn);
  }

  function showBoardDropdown(btn, item) {
    document.querySelectorAll('.board-dropdown').forEach(function(d) { d.remove(); });
    var dd = document.createElement('div');
    dd.className = 'board-dropdown';
    var id = idOf(item);
    if (state.boards.length === 0) {
      var hint = document.createElement('div');
      hint.style.cssText = 'padding:8px 14px;font-size:0.8125rem;color:var(--ink-soft)';
      hint.textContent = '尚無版板';
      dd.appendChild(hint);
    }
    state.boards.forEach(function(board) {
      var inBoard = board.items.indexOf(id) >= 0;
      var bBtn = document.createElement('button');
      bBtn.innerHTML = inBoard ? ic('check') + ' ' : '';
      bBtn.appendChild(document.createTextNode(board.name));
      bBtn.onclick = function() {
        var idx = board.items.indexOf(id);
        if (idx >= 0) board.items.splice(idx, 1); else board.items.push(id);
        dd.remove(); save(); renderBoardArea(); renderNews();
      };
      dd.appendChild(bBtn);
    });
    var newBtn = document.createElement('button');
    newBtn.style.borderTop = '1px solid var(--border)';
    newBtn.textContent = '＋ 新增版板…';
    newBtn.onclick = function() {
      dd.remove();
      var name = prompt('版板名稱：');
      if (!name || !name.trim()) return;
      var newId = 'b_' + Date.now();
      state.boards.push({id:newId, name:name.trim(), items:[id]});
      save(); renderBoardArea(); renderNews();
    };
    dd.appendChild(newBtn);
    btn.parentElement.appendChild(dd);
    setTimeout(function() {
      document.addEventListener('click', function close(e) {
        if (!dd.contains(e.target) && e.target !== btn) { dd.remove(); document.removeEventListener('click', close); }
      });
    }, 0);
  }

  // ⑨ 通知推送（頁面載入時檢查新文章）
  function checkNewArticles() {
    if (!NEWS.length) return;
    var lastSeen = localStorage.getItem('osh_last_seen');
    var newest = NEWS[0].date;
    if (lastSeen && newest > lastSeen) {
      var count = NEWS.filter(function(n) { return n.date > lastSeen; }).length;
      showNotifToast(count);
    }
    localStorage.setItem('osh_last_seen', newest);
  }

  function showNotifToast(count) {
    var toast = document.getElementById('notif-toast');
    toast.innerHTML = ic('bell') + ' 有 ' + count + ' 則新動態，點此查看未讀';
    toast.classList.add('show');
    toast.onclick = function() {
      toast.classList.remove('show');
      document.querySelectorAll('[data-filter]').forEach(function(b) {
        b.classList.toggle('active', b.dataset.filter === 'unread');
      });
      newsFilter = 'unread';
      currentBoard = null;
      renderBoardArea(); renderNews(); updateBadges();
      if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().then(function(perm) {
          if (perm === 'granted') {
            new Notification('職安法規觀測站', {body: '有 ' + count + ' 則新的職安動態'});
          }
        });
      }
    };
    setTimeout(function() { toast.classList.remove('show'); }, 10000);
  }

  // ─── 深色 / 淺色主題 ───────────────────────────────────────────
  function initTheme() {
    var saved = localStorage.getItem("osh_theme");
    if (saved) document.documentElement.setAttribute("data-theme", saved);
    _setThemeIcon();
  }
  // 沒手動選過主題時跟隨系統設定
  function _effectiveTheme() {
    return document.documentElement.getAttribute("data-theme") ||
      (window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  }
  function _setThemeIcon() {
    var btn = document.getElementById("theme-toggle");
    if (btn) btn.innerHTML = ic(_effectiveTheme() === "dark" ? "theme-light" : "theme-dark");
  }
  function toggleTheme() {
    var next = _effectiveTheme() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("osh_theme", next);
    _setThemeIcon();
  }

  // ─── 字體大小 ─────────────────────────────────────────────────
  function initFontSize() {
    var saved = localStorage.getItem("osh_font_sz") || "14";
    // 字級都用 rem，調整根字級即可整站縮放（14px 為預設，對應瀏覽器 100%）
    function applySize(sz) {
      document.documentElement.style.fontSize = (parseFloat(sz) / 14 * 100).toFixed(1) + "%";
    }
    applySize(saved);
    var range = document.getElementById("font-size-range");
    var label = document.getElementById("font-size-label");
    if (range) {
      range.value = saved;
      if (label) label.textContent = saved + "px";
      range.addEventListener("input", function() {
        var sz = range.value;
        applySize(sz);
        if (label) label.textContent = sz + "px";
        localStorage.setItem("osh_font_sz", sz);
      });
    }
  }

  // ─── 靜音關鍵字 ───────────────────────────────────────────────
  function renderMuteList() {
    var list = document.getElementById("mute-list");
    if (!list) return;
    list.innerHTML = "";
    state.mutedKeywords.forEach(function(kw, idx) {
      var chip = document.createElement("span");
      chip.className = "mute-chip";
      chip.innerHTML = kw + '<button title="移除" onclick="removeMuteKeyword(' + idx + ')">×</button>';
      list.appendChild(chip);
    });
    var autoToggle = document.getElementById("auto-mark-toggle");
    if (autoToggle) autoToggle.checked = !!state.autoMarkRead;
  }
  function addMuteKeyword() {
    var input = document.getElementById("mute-input");
    if (!input) return;
    var kw = input.value.trim();
    if (!kw || state.mutedKeywords.includes(kw)) { input.value = ""; return; }
    state.mutedKeywords.push(kw);
    input.value = "";
    save(); renderMuteList(); renderNews();
  }
  function removeMuteKeyword(idx) {
    state.mutedKeywords.splice(idx, 1);
    save(); renderMuteList(); renderNews();
  }
  // Enter 鍵新增靜音關鍵字
  var muteInput = document.getElementById("mute-input");
  if (muteInput) muteInput.addEventListener("keydown", function(e) { if (e.key === "Enter") addMuteKeyword(); });

  // ─── 自動標已讀（IntersectionObserver）────────────────────────
  var _autoMarkObserver = null;
  function setupAutoMark() {
    if (_autoMarkObserver) _autoMarkObserver.disconnect();
    if (!state.autoMarkRead) return;
    _autoMarkObserver = new IntersectionObserver(function(entries) {
      entries.forEach(function(entry) {
        if (!entry.isIntersecting) {
          var id = entry.target.dataset.id;
          if (id && !state.read[id]) {
            state.read[id] = true;
            save();
          }
        }
      });
    }, {threshold: 0.1});
    document.querySelectorAll('#newsList .item[data-id]').forEach(function(el) {
      _autoMarkObserver.observe(el);
    });
  }
  function toggleAutoMark() {
    var cb = document.getElementById("auto-mark-toggle");
    state.autoMarkRead = cb ? cb.checked : !state.autoMarkRead;
    save();
    if (state.autoMarkRead) setupAutoMark(); else if (_autoMarkObserver) _autoMarkObserver.disconnect();
  }
  // 設定面板 toggle 事件
  var amToggle = document.getElementById("auto-mark-toggle");
  if (amToggle) amToggle.addEventListener("change", toggleAutoMark);

  // ─── Web Share API ────────────────────────────────────────────
  function shareItem(item) {
    if (navigator.share) {
      navigator.share({title: item.title, url: item.link}).catch(function() {});
    } else {
      navigator.clipboard.writeText(item.link).then(function() {
        var t = document.createElement("div");
        t.innerHTML = ic('check') + " 連結已複製";
        t.style.cssText = "position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:var(--text);color:var(--white);padding:6px 14px;border-radius:6px;font-size:0.8125rem;z-index:9999";
        document.body.appendChild(t);
        setTimeout(function() { t.remove(); }, 2000);
      }).catch(function() { prompt("複製連結：", item.link); });
    }
  }

  // ─── 長按右鍵選單 ─────────────────────────────────────────────
  var _ctxTimer = null;
  function showCtxMenu(x, y, item) {
    var menu = document.getElementById("ctx-menu");
    if (!menu) return;
    var id = idOf(item);
    menu.innerHTML = "";
    function addBtn(label, fn, key) {
      var btn = document.createElement("button");
      if (key) btn.innerHTML = ic(key) + ' ';
      btn.appendChild(document.createTextNode(label));
      btn.onclick = function() { menu.style.display = "none"; fn(); };
      menu.appendChild(btn);
    }
    addBtn("分享", function() { shareItem(item); });
    addBtn(state.readLater[id] ? "移除稍後閱讀" : "加入稍後閱讀", function() {
      if (state.readLater[id]) delete state.readLater[id]; else state.readLater[id] = true;
      save(); renderNews();
    });
    addBtn(state.starred[id] ? "取消收藏" : "收藏", function() {
      state.starred[id] = !state.starred[id]; save(); renderNews();
    });
    var sep = document.createElement("div"); sep.className = "ctx-sep"; menu.appendChild(sep);
    addBtn(state.read[id] ? "標為未讀" : "標為已讀", function() {
      state.read[id] = !state.read[id]; save(); renderNews();
    });
    // 定位
    var vw = window.innerWidth, vh = window.innerHeight;
    menu.style.display = "block";
    var mw = menu.offsetWidth, mh = menu.offsetHeight;
    menu.style.left = (x + mw > vw ? vw - mw - 8 : x) + "px";
    menu.style.top = (y + mh > vh ? vh - mh - 8 : y) + "px";
    setTimeout(function() {
      document.addEventListener("click", function _close() {
        menu.style.display = "none";
        document.removeEventListener("click", _close);
      });
    }, 0);
  }
  function setupLongPress(el, item) {
    var timer = null;
    el.addEventListener("pointerdown", function(e) {
      if (e.button !== 0) return;
      timer = setTimeout(function() {
        showCtxMenu(e.clientX, e.clientY, item);
      }, 500);
    });
    el.addEventListener("pointerup", function() { clearTimeout(timer); });
    el.addEventListener("pointercancel", function() { clearTimeout(timer); });
    el.addEventListener("pointermove", function() { clearTimeout(timer); });
    // 右鍵也顯示選單
    el.addEventListener("contextmenu", function(e) {
      e.preventDefault();
      showCtxMenu(e.clientX, e.clientY, item);
    });
  }

  // ─── 法規收藏（收藏的法規有新修正時會提示）────────────────────
  function toggleStarLaw(name) {
    if (state.starredLaws[name]) {
      delete state.starredLaws[name];
    } else {
      state.starredLaws[name] = true;
      // 記錄目前版本，之後才能偵測新修訂
      var r = REGISTRY.find(function(x) { return x.name === name; });
      if (r && r.date) state.lawLastSeen[name] = r.date;
    }
    save(); renderRegistry();
    return !!state.starredLaws[name];
  }
  function checkStarredUpdates() {
    var updated = REGISTRY.filter(function(r) {
      return state.starredLaws[r.name] && state.lawLastSeen[r.name] &&
             r.date && r.date > state.lawLastSeen[r.name];
    });
    if (updated.length) {
      var msg = updated.length + ' 筆收藏法規已更新：' + updated.map(function(r) { return r.name; }).join('、');
      var toast = document.getElementById('notif-toast');
      toast.textContent = msg;
      toast.classList.add('show');
      toast.onclick = function() {
        toast.classList.remove('show');
        document.querySelectorAll("[data-lawfilter]").forEach(function(b) {
          b.classList.toggle("active", b.dataset.lawfilter === "starred");
        });
        lawFilter = "starred"; renderRegistry();
        switchTab("registry");
      };
      setTimeout(function() { toast.classList.remove('show'); }, 12000);
    }
  }

  // ─── 合規 Checklist ───────────────────────────────────────────
  function toggleCheck(lawName, idx, checked) {
    if (!state.checklists) state.checklists = {};
    if (!state.checklists[lawName]) state.checklists[lawName] = {};
    state.checklists[lawName][idx] = checked;
    save();
    // 即時更新 UI（不重新整個 drawer）
    var row = document.getElementById('ckrow_' + idx);
    if (row) row.classList.toggle('done', checked);
    // 更新進度條
    var ckItems = CHECKLISTS[lawName];
    if (ckItems) {
      var ckState = state.checklists[lawName] || {};
      var doneCount = Object.keys(ckState).filter(function(k) { return ckState[k]; }).length;
      var pct = Math.round(doneCount / ckItems.length * 100);
      var bar = document.querySelector('.ck-progress-bar');
      if (bar) bar.style.width = pct + '%';
      var hTitle = document.querySelector('.checklist-section h3 span');
      if (hTitle) hTitle.textContent = doneCount + '/' + ckItems.length + ' 完成 (' + pct + '%)';
    }
  }

  // ─── 法規並排對比 ─────────────────────────────────────────────
  function _fillCompareSelect(sel, filterQ, label) {
    var cur = sel.value;
    sel.innerHTML = '<option value="">— 選擇' + (label||'法規') + ' —</option>';
    REGISTRY.forEach(function(r, i) {
      if (r.articles && r.articles.length > 0) {
        if (filterQ) {
          var q = filterQ;
          var hit = r.name.includes(q) ||
                    (r.scope && r.scope.includes(q)) ||
                    (r.cat && r.cat.includes(q));
          if (!hit) return;
        }
        var opt = document.createElement('option');
        opt.value = i; opt.textContent = r.name;
        if (String(i) === cur) opt.selected = true;
        sel.appendChild(opt);
      }
    });
  }
  function openCompare() {
    var modal = document.getElementById('compare-modal');
    var selA = document.getElementById('compare-sel-a');
    var selB = document.getElementById('compare-sel-b');
    var fA = document.getElementById('compare-filter-a');
    var fB = document.getElementById('compare-filter-b');
    _fillCompareSelect(selA, fA ? fA.value : '', '法規 A');
    _fillCompareSelect(selB, fB ? fB.value : '', '法規 B');
    if (fA) {
      fA.oninput = function() { _fillCompareSelect(selA, fA.value, '法規 A'); renderCompare(); };
    }
    if (fB) {
      fB.oninput = function() { _fillCompareSelect(selB, fB.value, '法規 B'); renderCompare(); };
    }
    modal.classList.add('open');
    renderCompare();
  }
  function closeCompare() {
    document.getElementById('compare-modal').classList.remove('open');
  }
  function renderCompare() {
    var selA = document.getElementById('compare-sel-a');
    var selB = document.getElementById('compare-sel-b');
    var cols = document.getElementById('compare-cols');
    if (!cols) return;
    function colHtml(sel) {
      if (!sel.value) return '<div class="compare-col"><p style="color:var(--ink-soft);font-size:0.8125rem;padding:12px">請選擇法規</p></div>';
      var r = REGISTRY[+sel.value];
      if (!r) return '';
      var pcode = r.pcode || '';
      var artBase = pcode ? 'https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=' + pcode + '&flno=' : '';
      var statusCls = r.status === '廢止' ? 'status-off' : r.status === '未生效' ? 'status-pending' : 'status-now';
      var h = '<div class="compare-col"><h4>' + r.name + ' <span class="' + statusCls + '">' + (r.status||'現行') + '</span></h4>';
      if (r.scope) h += '<div class="scope-text" style="font-size:0.75rem;margin-bottom:8px">' + r.scope.replace(/</g,'&lt;').replace(/>/g,'&gt;') + '</div>';
      if (r.articles && r.articles.length) {
        var delA = (r.deleted_articles && r.deleted_articles.length) ? r.deleted_articles : [];
        var penA = new Set((r.penalty_articles || []).map(function(pa) { return pa.no; }));
        var prevA = artPreviews(r);
        h += '<div style="font-size:0.75rem;color:var(--ink-soft);margin-bottom:4px">' +
          r.articles.length + ' 條有效' + (delA.length ? '・' + delA.length + ' 條已刪除' : '') +
          (penA.size ? '・<span style="color:var(--danger)">' + penA.size + ' 罰則</span>' : '') + '</div>';
        r.articles.forEach(function(no) {
          var isPen = penA.has(no);
          var prev = prevA[no] ? prevA[no].replace(/"/g,'&quot;') : '';
          var ta = prev ? ' title="' + prev + '"' : '';
          var style = isPen ? 'color:var(--danger);font-weight:600' : 'color:var(--stamp)';
          h += artBase
            ? '<div class="compare-art"><a href="' + artBase + encodeURIComponent(no) + '" target="_blank" class="art-no" style="' + style + '"' + ta + '>第' + no + '條</a></div>'
            : '<div class="compare-art"><span class="art-no" style="' + style + '"' + ta + '>第' + no + '條</span></div>';
        });
        if (delA.length > 0) {
          h += '<details class="deleted-arts-section" style="margin-top:6px">' +
            '<summary class="deleted-arts-toggle">已刪除條文（' + delA.length + ' 條）</summary>';
          delA.forEach(function(no) {
            h += artBase
              ? '<div class="compare-art"><a href="' + artBase + encodeURIComponent(no) + '" target="_blank" class="art-no art-chip-deleted" style="color:var(--ink-soft)">第' + no + '條</a></div>'
              : '<div class="compare-art"><span class="art-no art-chip-deleted" style="color:var(--ink-soft)">第' + no + '條</span></div>';
          });
          h += '</details>';
        }
      }
      return h + '</div>';
    }
    cols.innerHTML = colHtml(selA) + colHtml(selB);
  }

  function buildCatFilters() {
    const cf = document.getElementById("catFilters");
    function makeBtn(label, value) {
      const btn = document.createElement("button");
      btn.className = "cat-btn" + (value === "all" ? " active" : "");
      btn.dataset.cat = value;
      btn.textContent = label;
      btn.onclick = () => {
        catFilter = value;
        document.querySelectorAll("#catFilters .cat-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        registryPage = 1; renderRegistry();
      };
      cf.appendChild(btn);
    }
    makeBtn("全部分類", "all");
    CATEGORIES.forEach(c => makeBtn(c, c));
  }

  function renderRegistry() {
    saveUiPrefs();
    let rows = REGISTRY.slice();
    if (catFilter !== "all") rows = rows.filter(r => r.cat === catFilter);
    if (lawFilter === "starred") rows = rows.filter(r => state.starredLaws[r.name]);
    if (lawFilter === "recent")   rows = rows.filter(r => isRecent(r.date));
    if (lawFilter === "recent3m") rows = rows.filter(r => isRecent3m(r.date));
    if (lawFilter === "upcoming") rows = rows.filter(r => r.effective);
    if (lawFilter === "detected") rows = rows.filter(isDetectedRecent);
    document.getElementById("detectDaysBox").hidden = lawFilter !== "detected";
    if (lawFilter === "unread")   rows = rows.filter(r => (isNewLaw(r) || isRecent(r.date) || isRecent3m(r.date)) && !state.readLaws[r.name]);
    if (penaltyFilter) rows = rows.filter(r => r.penalty_articles && r.penalty_articles.length > 0);
    if (inspectFilter) rows = rows.filter(r => INSPECTION_FOCUS.hasOwnProperty(r.name));
    const q = document.getElementById("lawSearch").value.trim();
    var fuseActive = false;
    var baseRows = rows;
    // 完整條文搜尋：命中的條號（全文檔載入後才有；載入完成會自動重繪）
    var ftHits = {};
    if (q.length >= 2) {
      ensureFulltext();
      if (FT) Object.keys(FT).forEach(function(name) {
        var arts = FT[name], nos = Object.keys(arts).filter(function(no) { return arts[no].includes(q); });
        if (nos.length) ftHits[name] = nos;
      });
    }
    if (q) {
      if (q.length >= 2 && window.Fuse) {
        if (!_fuseIndex) _fuseIndex = new Fuse(REGISTRY, {
          keys:[{name:'name',weight:3},{name:'scope',weight:1.5},{name:'authority',weight:1},{name:'cat',weight:.8}],
          includeScore:true, threshold:0.4, minMatchCharLength:2
        });
        var hits = _fuseIndex.search(q, {limit:200});
        var nameSet = new Set(rows.map(r => r.name));
        rows = hits.filter(h => nameSet.has(h.item.name)).map(h => h.item);
        fuseActive = true;
      } else {
        rows = rows.filter(r => r.name.includes(q)||(r.scope&&r.scope.includes(q))||(r.note&&r.note.includes(q))||(r.authority&&r.authority.includes(q)));
      }
      // 條文全文命中但名稱／摘要沒命中的法規，補在後面
      if (Object.keys(ftHits).length) {
        var have = new Set(rows.map(r => r.name));
        rows = rows.concat(baseRows.filter(r => ftHits[r.name] && !have.has(r.name)));
      }
    }

    if (!fuseActive && lawFilter === "detected") {
      rows.sort((a, b) => b.detected.localeCompare(a.detected) || a.name.localeCompare(b.name, "zh-Hant"));  // 最近偵測在前
    } else if (!fuseActive && lawFilter === "upcoming") {
      rows.sort((a, b) => a.effective.localeCompare(b.effective) || a.name.localeCompare(b.name, "zh-Hant"));  // 依施行日先後
    } else if (!fuseActive) {
      if (sortMode === "date") {
        rows.sort((a, b) => {
          if (!a.date && !b.date) return a.name.localeCompare(b.name, "zh-Hant");
          if (!a.date) return 1; if (!b.date) return -1;
          return b.date.localeCompare(a.date);
        });
      } else if (sortMode === "name") {
        rows.sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
      } else {
        rows.sort((a, b) => {
          const ci = CATEGORIES.indexOf(a.cat), cj = CATEGORIES.indexOf(b.cat);
          if (ci !== cj) return (ci < 0 ? 999 : ci) - (cj < 0 ? 999 : cj);
          const tierOrder = {act:0,reg:1,dir:2,notice:3};
          if (a.tier !== b.tier) return (tierOrder[a.tier]||9) - (tierOrder[b.tier]||9);
          return a.name.localeCompare(b.name, "zh-Hant");
        });
      }
    }

    const confirmed = rows.filter(r => r.date).length;

    document.getElementById("mainTableScroll").style.display = regViewMode === "table" ? "" : "none";
    document.getElementById("registryPager").style.display = regViewMode === "table" ? "" : "none";
    document.getElementById("lawTimeline").style.display = regViewMode === "timeline" ? "block" : "none";
    document.getElementById("lawGraph").style.display = regViewMode === "graph" ? "block" : "none";
    document.getElementById("riskMatrix").style.display = regViewMode === "matrix" ? "block" : "none";
    document.getElementById("penaltyView").style.display = regViewMode === "penalty" ? "block" : "none";

    if (regViewMode === "penalty") { _renderPenaltyView(rows); return; }

    if (regViewMode === "timeline") {
      document.getElementById("registryMeta").textContent = "時間軸：顯示 " + rows.length + " 筆，依最新修正日期排列";
      _renderTimeline(rows); return;
    }
    if (regViewMode === "graph") {
      var crossCount = REGISTRY.filter(r => r.cross_refs && Object.keys(r.cross_refs).length > 0).length;
      document.getElementById("registryMeta").textContent = "關係圖譜：" + REGISTRY.filter(r => r.articles && r.articles.length).length + " 部法規，" + crossCount + " 部含交叉引用（拖曳移動節點，滾輪縮放）";
      renderGraph(); return;
    }
    if (regViewMode === "matrix") {
      document.getElementById("registryMeta").textContent = "風險矩陣：依處分件數排名（X軸，" + INSPECTION_META.year + " 年職安署處分資料）× 最高罰鍰（Y軸）定位各法規合規優先順序，泡泡大小＝條文數";
      renderRiskMatrix(); return;
    }

    const totalPages = Math.max(1, Math.ceil(rows.length / REGISTRY_PAGE_SIZE));
    if (registryPage > totalPages) registryPage = totalPages;
    const pageStart = (registryPage - 1) * REGISTRY_PAGE_SIZE;
    const pageRows = rows.slice(pageStart, pageStart + REGISTRY_PAGE_SIZE);
    _regRows = rows;

    document.getElementById("registryMeta").textContent =
      "顯示 " + rows.length + " 筆（共 " + REGISTRY.length + " 筆），已確認修正日期 " + confirmed + " 筆" +
      (totalPages > 1 ? "，第 " + registryPage + " / " + totalPages + " 頁" : "");

    document.getElementById("registryBody").innerHTML = pageRows.map(function(r, i) {
      var idx = pageStart + i;
      const recent3m = isRecent3m(r.date) && !isNewLaw(r);
      const recent = isRecent(r.date) && !isNewLaw(r) && !recent3m;
      const isnew = isNewLaw(r);
      const badge = isnew ? '<span class="badge badge-green">' + ic('new-law') + ' 新訂</span>'
                  : recent3m ? '<span class="badge badge-yellow">' + ic('recent') + ' 近 3 月修正</span>'
                  : recent   ? '<span class="badge badge-gray">' + ic('recent') + ' 近 1 年修正</span>' : "";
      const chgSum = (recent || recent3m) ? _chgSummary(r) : '';
      const dateText = r.date || "待確認";
      const dateCls = r.date ? "rdate" : "rdate unconfirmed";
      const noteTxt = (r.note && !isnew) ? '<br><small style="color:var(--ink-soft);font-size:0.75rem">' + r.note + '</small>' : "";
      const starred = state.starredLaws[r.name];
      const hasUpdate = !!starred && state.lawLastSeen[r.name] && r.date && r.date > state.lawLastSeen[r.name];
      const isUnread = (isnew || recent || recent3m) && !state.readLaws[r.name];
      const statusBadge = r.effective ? '<span class="badge badge-red" title="已修正公布，尚未施行">' + ic('upcoming') + ' ' + effLabel(r) + '</span>'
                        : r.status === '廢止' ? '<span class="badge badge-gray">廢止</span>'
                        : r.status === '未生效' ? '<span class="badge badge-red">未生效</span>' : '';
      const detBadge = isDetectedRecent(r)
        ? '<span class="badge badge-blue" title="官方修正發布 ' + (r.date || '') + '，觀測站於 ' + r.detected + ' 偵測到新版本">' + ic('detected') + ' 新偵測 ' + r.detected.slice(5).replace('-', '/') + '</span>' : '';
      const pend = pendingDrafts(r);
      const draftBadge = pend.length
        ? '<span class="meta-item meta-match" title="尚未反映到現行條文的修正草案"><i data-ic="draft" aria-hidden="true"></i>修正草案 ' + pend.length + ' 筆' + (pend.some(_draftOpen) ? '・預告中' : '') + '</span>' : '';
      // ③ 全文搜尋：標示透過條文內容命中的法規
      var artMatchBadge = '';
      if (q && !r.name.includes(q) && ftHits[r.name]) {
        var fn = ftHits[r.name];
        artMatchBadge = '<span class="meta-item meta-match"><i data-ic="text-match" aria-hidden="true"></i>條文符合：第' +
          fn.slice(0,3).join('、') + (fn.length > 3 ? '…（共 ' + fn.length + ' 條）' : '') + '條</span>';
      }
      var penBadge = (penaltyFilter && r.penalty_articles && r.penalty_articles.length > 0)
        ? '<span class="meta-item meta-danger"><i data-ic="penalty" aria-hidden="true"></i>罰則 ' + r.penalty_articles.length + ' 條</span>' : '';
      var inspBadge = INSPECTION_FOCUS.hasOwnProperty(r.name)
        ? '<span class="meta-item meta-danger" title="' + inspectTip(INSPECTION_FOCUS[r.name]) + '"><i data-ic="inspect" aria-hidden="true"></i>稽查重點 #' + INSPECTION_FOCUS[r.name].rank+ '</span>' : '';
      // 風險評分點點（1~5 顆）
      (function() {
        var rs = 0;
        var fi = INSPECTION_FOCUS[r.name];
        if (fi) rs += Math.max(0, 11 - fi.rank) * 8;
        if (r.penalty_articles && r.penalty_articles.length) {
          var mf = 0;
          r.penalty_articles.forEach(function(pa){ if ((pa.fine_max||0)>mf) mf=pa.fine_max||0; });
          rs += Math.min(50, mf * 2);
          if (r.penalty_articles.some(function(pa){ return pa.criminal; })) rs += 20;
        }
        if (isRecent3m(r.date)) rs += 15;
        else if (isRecent(r.date)) rs += 8;
        rs = Math.min(100, Math.round(rs));
        var lvl = rs >= 80 ? 5 : rs >= 60 ? 4 : rs >= 40 ? 3 : rs >= 20 ? 2 : rs > 0 ? 1 : 0;
        if (lvl > 0) {
          var dots = '';
          for (var di=1; di<=5; di++) dots += '<span class="risk-dot ' + (di<=lvl ? 'on' : 'off') + '"></span>';
          inspBadge += '<span class="meta-item risk-dots risk-lvl-' + lvl + '" title="合規風險評分 ' + rs + '/100（點擊風險矩陣查看）">' + dots + '</span>';
        }
      })();
      var metaLine = (chgSum ? '<span class="chg-summary">' + chgSum + '</span>' : '') + draftBadge + artMatchBadge + penBadge + inspBadge;
      return '<tr class="' + (isUnread ? 'law-unread' : '') + (hasUpdate ? ' law-updated' : '') + '">' +
        '<td data-label="" class="star-cell"><button class="star-btn' + (starred ? ' on' : '') + '" data-law="' + r.name.replace(/"/g, '&quot;') + '" title="收藏" aria-label="收藏">' + ic(starred ? 'star-on' : 'star') + '</button></td>' +
        '<td data-label="法規名稱" class="rname"><div class="rname-line">' + (isUnread ? '<span class="unread-dot" title="未讀"></span>' : '') + '<button class="rname-btn" data-idx="' + idx + '">' + r.name + '</button>' + badge + statusBadge + detBadge + (hasUpdate ? '<span class="badge badge-blue">收藏後已更新</span>' : '') + '</div>' +
          (metaLine ? '<div class="rmeta">' + metaLine + '</div>' : '') + '</td>' +
        '<td data-label="分類" class="rcat">' + (r.cat || '—') + '</td>' +
        '<td data-label="位階"><span class="tier-tag ' + r.tier + '">' + TIER_LABEL[r.tier] + '</span></td>' +
        '<td data-label="修正日期" class="' + dateCls + '">' + dateText + '</td>' +
        '<td data-label="來源">' + (function(r){
          var lbl = r.src_type==='guide' ? '指引' : '全文';
          var ttl = r.src_type==='xml' ? '全國法規資料庫（每日自動更新）' : r.src_type==='guide' ? 'OSHA 技術指引（手動維護）' : '手動維護';
          return '<a href="'+r.source+'" target="_blank" rel="noopener" class="src-link" title="'+ttl+'">'+lbl+'<i data-ic="external" aria-hidden="true"></i></a>' +
            (r.src_type==='xml' ? '' : '<span class="src-note">' + (r.src_type==='guide' ? '指引' : '手動') + '</span>');
        })(r) + '</td>' +
        '</tr>';
    }).join("");

    // 分頁控制
    var pager = document.getElementById("registryPager");
    if (totalPages <= 1) {
      pager.innerHTML = "";
    } else {
      var pbtns = '<button data-pgact="prev"' + (registryPage === 1 ? ' disabled' : '') + '>‹ 上頁</button>';
      for (var p = 1; p <= totalPages; p++) {
        pbtns += '<button data-pgact="goto" data-pgno="' + p + '" class="' + (p === registryPage ? 'active' : '') + '">' + p + '</button>';
      }
      pbtns += '<button data-pgact="next"' + (registryPage === totalPages ? ' disabled' : '') + '>下頁 ›</button>';
      pager.innerHTML = pbtns;
      pager.querySelectorAll('[data-pgact="prev"]').forEach(function(b) {
        b.onclick = function() { registryPage--; renderRegistry(); };
      });
      pager.querySelectorAll('[data-pgact="goto"]').forEach(function(b) {
        b.onclick = function() { registryPage = +b.dataset.pgno; renderRegistry(); };
      });
      pager.querySelectorAll('[data-pgact="next"]').forEach(function(b) {
        b.onclick = function() { registryPage++; renderRegistry(); };
      });
    }

    document.querySelectorAll(".star-btn").forEach(btn => {
      btn.onclick = () => toggleStarLaw(btn.dataset.law);
    });
    document.querySelectorAll(".rname-btn").forEach(btn => {
      btn.onclick = () => openDrawer(_regRows[+btn.dataset.idx]);
    });
    updateUnreadLawCount();
  }

  function _escHtml(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  var CHG_LABEL = { mod:['修正','chg-modified'], add:['增訂','chg-added'], del:['刪除','chg-deleted'] };

  // 前 3 條預設展開，其餘收合
  function _diffSectionHtml(r) {
    var d = LAW_DIFFS[r.name] || {}, ch = lawChanges(r);
    var h = '<h3>修正條文對照（' + ch.length + ' 條）</h3>';
    h += '<div class="diff-head">前版 ' + _escHtml(d.prev_ver || '—') + ' → 現行 ' + (r.date || '') + (r.status === '未生效' ? '（尚未施行）' : '') + '</div>';
    h += '<div class="diff-counts">' + _chgCountChips(ch) + '</div>';
    h += '<div class="diff-tools">' +
      '<button type="button" class="art-copy-btn" data-diffact="expand">全部展開</button>' +
      '<button type="button" class="art-copy-btn" data-diffact="collapse">全部收合</button>' +
      '</div>';
    ch.forEach(function(c, i) {
      var lab = CHG_LABEL[c.type];
      h += '<details class="diff-card" data-no="' + c.no + '"' + (i < 3 ? ' open' : '') + '>' +
        '<summary><div class="diff-sum"><span class="diff-no">第' + c.no + '條</span><span class="chg-chip ' + lab[1] + '">' + lab[0] + '</span></div></summary>' +
        '<div class="diff-body">' + _segsHtml(c.segs) + '</div></details>';
    });
    return h;
  }

  function _segsHtml(segs) {
    return segs.map(function(s) {
      var t = _escHtml(s[1]);
      return s[0] === '-' ? '<del>' + t + '</del>' : s[0] === '+' ? '<ins>' + t + '</ins>' : t;
    }).join('');
  }

  // 更早的修正：資料放在 history/<pcode>.json，點開才載入
  function _histHtml(d) {
    return d.steps.map(function(s) {
      var cards = s.changes.length ? s.changes.map(function(c) {
        var lab = CHG_LABEL[c.type];
        return '<details class="diff-card"><summary><div class="diff-sum"><span class="diff-no">第' + c.no + '條</span><span class="chg-chip ' + lab[1] + '">' + lab[0] + '</span></div></summary>' +
          '<div class="diff-body">' + _segsHtml(c.segs) + '</div></details>';
      }).join('') : '<div class="diff-head">兩版條文無差異</div>';
      return '<details class="diff-card hist-step"><summary><div class="diff-sum"><span class="diff-no">' + s.from + ' → ' + s.to + '</span>' +
        _chgCountChips(s.changes) + '</div></summary><div class="hist-step-body">' + cards + '</div></details>';
    }).join('');
  }
  function _bindHist(r) {
    var btn = document.getElementById('hist-btn');
    if (!btn) return;
    var body = document.getElementById('hist-body'), n = LAW_DIFFS[r.name].hist;
    var label = ic('history') + ' 查看更早的修正（' + n + ' 次）';
    btn.onclick = function() {
      if (body.dataset.open === '1') { body.innerHTML = ''; body.dataset.open = '0'; btn.innerHTML = label; return; }
      btn.disabled = true; btn.textContent = '載入中…';
      fetch('history/' + encodeURIComponent(r.pcode) + '.json')
        .then(function(res) { if (!res.ok) throw new Error(res.status); return res.json(); })
        .then(function(d) { body.innerHTML = _histHtml(d); body.dataset.open = '1'; btn.textContent = '收合更早的修正'; btn.disabled = false; })
        .catch(function() {
          body.innerHTML = '<div class="diff-head">無法載入歷史版本資料（需由網站開啟，直接開啟本機檔案時不支援）。</div>';
          btn.innerHTML = label; btn.disabled = false;
        });
    };
  }

  function _bindDiff(r) {
    var wrap = document.getElementById('diff-wrap');
    if (!wrap) return;
    wrap.onclick = function(e) {
      var act = e.target.closest('[data-diffact]');
      if (act) wrap.querySelectorAll('.diff-card').forEach(function(dc) { dc.open = act.dataset.diffact === 'expand'; });
    };
  }

  var _drawerLaw = null;
  function openDrawer(r) {
    _drawerLaw = r;
    if (!FT) ensureFulltext();
    try { history.replaceState(null, '', '#law=' + encodeURIComponent(lawKey(r))); } catch (e) {}
    const pcode = r.pcode || "";
    const artBase = pcode ? "https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=" + pcode + "&flno=" : "";
    const isStar = !!state.starredLaws[r.name];

    // 標題 + 收藏按鈕
    document.getElementById("drawer-title").innerHTML =
      '<a href="' + r.source + '" target="_blank" rel="noopener">' + r.name + ' ↗</a>' +
      '<button class="star-btn' + (isStar ? ' on' : '') + '" id="star-btn-drawer" title="收藏（修正時提示）" aria-label="收藏">' + ic(isStar ? 'star-on' : 'star') + '</button>';
    document.getElementById("star-btn-drawer").onclick = function() {
      var on = toggleStarLaw(r.name);
      this.classList.toggle('on', on); this.innerHTML = ic(on ? 'star-on' : 'star');
    };

    // 收藏法規的異動提示
    var noticeHtml = '';
    if (isStar && state.lawLastSeen[r.name] && r.date && r.date > state.lawLastSeen[r.name]) {
      noticeHtml = '<div class="sub-notice">' + ic('warning') + ' 此法規自您上次查看後已於 ' + r.date + ' 修訂，請注意更新內容。</div>';
    }

    // 主體 meta
    var statusCls = r.status === '廢止' ? 'status-off' : r.status === '未生效' ? 'status-pending' : 'status-now';
    var statusLabel = r.effective ? effLabel(r) : (r.status || '現行');
    let html = noticeHtml + '<div class="drawer-meta">' +
      '<span>' + (TIER_LABEL[r.tier] || r.tier) + '</span>' +
      '<span class="' + statusCls + '">' + statusLabel + '</span>' +
      (r.cat ? '<span>' + r.cat + '</span>' : '') +
      (r.date ? '<span>最新修正 ' + r.date + '</span>' : '<span style="color:var(--text-3)">日期待確認</span>') +
      (r.detected ? '<span title="觀測站偵測到這一版的日期">偵測 ' + r.detected + '</span>' : '') +
      (r.has_table ? '<span style="background:var(--warning-bg);color:var(--warning)">含附表</span>' : '') +
      '</div>';

    // 主管機關
    if (r.authority) {
      html += '<div class="authority-row">主管機關：<span>' + r.authority + '</span></div>';
    }

    // 施行提醒
    if (r.effective) {
      var effDays = daysUntil(r.effective);
      html += '<div class="eff-notice"><i data-ic="upcoming" aria-hidden="true"></i><div>' +
        '<b>本次修正將於 ' + r.effective + ' 施行' + (effDays > 0 ? '（剩 ' + effDays + ' 天）' : '') + '</b>' +
        '<div>' + (LAW_DIFFS[r.name] ? '下方「修正條文對照」即施行後的新規定，' : '') + '請在施行日前完成準備。</div></div></div>';
    }

    // 附表提示
    if (r.has_table) {
      html += '<div class="drawer-section"><div class="drawer-table-note">' +
        ic('warning') + ' 本法規含附表／附件，請至全文頁面查看或下載。' +
        '</div></div>';
    }

    // 適用範圍（前3條）
    if (r.scope) {
      html += '<div class="drawer-section scope-section"><h3>適用範圍</h3>' +
        '<div class="scope-text">' + r.scope.replace(/</g,'&lt;').replace(/>/g,'&gt;') + '</div>' +
        '</div>';
    }

    // 最新修正詳情
    var lr = r.latest_revision;
    if (lawDiffCount(r)) {
      html += '<div class="drawer-section diff-section" id="diff-wrap">' + (LAW_DIFF_FULL ? _diffSectionHtml(r)
        : '<h3>修正條文對照（' + lawDiffCount(r) + ' 條）</h3><div class="diff-head">載入中…</div>') + '</div>';
      if (LAW_DIFFS[r.name].hist) html += '<div class="drawer-section hist-section">' +
        '<button type="button" class="art-copy-btn" id="hist-btn">' + ic('history') + ' 查看更早的修正（' + LAW_DIFFS[r.name].hist + ' 次）</button>' +
        '<div id="hist-body"></div></div>';
    } else if (lr && (lr.is_full || (lr.modified && lr.modified.length) || (lr.added && lr.added.length) || (lr.deleted && lr.deleted.length))) {
      var lrDate = r.date || '';
      html += '<div class="drawer-section"><div class="latest-rev-block">';
      html += '<h4>最新修正' + (lrDate ? '　' + lrDate : '') + '</h4>';
      if (lr.is_full) {
        html += '<div class="latest-rev-row"><span class="rev-label chg-modified">' + ic('edit') + ' 全文</span><span class="rev-arts">全文修正</span></div>';
      } else {
        if (lr.modified && lr.modified.length) {
          html += '<div class="latest-rev-row"><span class="rev-label chg-modified">' + ic('edit') + ' 修正（' + lr.modified.length + '條）</span></div>';
          html += '<div class="rev-chips">';
          lr.modified.forEach(function(no) {
            html += artBase
              ? '<a href="'+artBase+encodeURIComponent(no)+'" target="_blank" class="art-chip">第'+no+'條</a>'
              : '<span class="art-chip">第'+no+'條</span>';
          });
          html += '</div>';
        }
        if (lr.added && lr.added.length) {
          html += '<div class="latest-rev-row"><span class="rev-label chg-added">' + ic('added') + ' 增訂（' + lr.added.length + '條）</span></div>';
          html += '<div class="rev-chips">';
          lr.added.forEach(function(no) {
            html += artBase
              ? '<a href="'+artBase+encodeURIComponent(no)+'" target="_blank" class="art-chip art-chip-added">第'+no+'條</a>'
              : '<span class="art-chip art-chip-added">第'+no+'條</span>';
          });
          html += '</div>';
        }
        if (lr.deleted && lr.deleted.length) {
          html += '<div class="latest-rev-row"><span class="rev-label chg-deleted">' + ic('deleted') + ' 刪除（' + lr.deleted.length + '條）</span></div>';
          html += '<div class="rev-chips">';
          lr.deleted.forEach(function(no) {
            html += '<span class="art-chip art-chip-deleted">第'+no+'條</span>';
          });
          html += '</div>';
        }
      }
      html += '</div></div>';
    }

    // ⑤ 法規交叉引用
    var cr = r.cross_refs;
    if (cr && Object.keys(cr).length) {
      html += '<div class="drawer-section"><h3>條文引用其他法規</h3><div class="cross-ref-list">';
      Object.keys(cr).sort().forEach(function(lawName) {
        var arts = cr[lawName];
        var searchUrl = 'https://law.moj.gov.tw/LawClass/LawSearchContent.aspx?pc=&searchType=Keyword&searchField=law&searchContent=' + encodeURIComponent(lawName);
        html += '<div class="cross-ref-row">';
        html += '<a href="' + searchUrl + '" target="_blank" class="cross-ref-law">' + lawName + '</a>';
        html += '<span class="cross-ref-arts">第' + arts.join('、') + '條</span>';
        html += '</div>';
      });
      html += '</div></div>';
    }

    // 沿革摘要
    if (r.summary) {
      html += '<div class="drawer-section"><h3>沿革摘要</h3>' +
        '<div class="drawer-summary">' + r.summary.replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\n/g,'<br>') + '</div>' +
        '</div>';
    }

    // ── 罰則條文（結構化）
    if (r.penalty_articles && r.penalty_articles.length > 0) {
      var maxFine = Math.max.apply(null, r.penalty_articles.map(function(pa) { return pa.fine_max || 0; }));
      html += '<div class="drawer-section penalty-section"><h3>罰則條文（' + r.penalty_articles.length + ' 條）</h3>';
      r.penalty_articles.forEach(function(pa) {
        var t = (pa.text || '').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        t = t.replace(/(罰(?:鍰|款)[^。；\n]*(?:萬|千)元[^。；\n]*)/g, '<strong style="color:var(--danger)">$1</strong>');
        html += '<div class="penalty-art"><span class="art-no">第' + pa.no + '條</span>';
        // 結構化資訊列
        var hasMeta = pa.fine_max || pa.criminal || (pa.liable && pa.liable.length);
        if (hasMeta) {
          html += '<div class="penalty-struct">';
          if (pa.fine_max) {
            var fineLabel = (pa.fine_min ? pa.fine_min + '～' + pa.fine_max : '≤' + pa.fine_max) + ' 萬元';
            var pct = maxFine > 0 ? Math.round((pa.fine_max / maxFine) * 100) : 50;
            html += '<span class="penalty-fine-label">罰鍰 ' + fineLabel + '</span>'
              + '<span class="penalty-fine-bar"><span class="penalty-fine-fill" style="width:' + pct + '%"></span></span>';
          }
          if (pa.criminal) html += '<span class="penalty-struct-tag pst-criminal">' + ic('criminal') + ' ' + pa.criminal + '</span>';
          if (pa.repeated) html += '<span class="penalty-struct-tag pst-repeat">↻ 按次處罰</span>';
          if (pa.liable && pa.liable.length)
            pa.liable.forEach(function(l) { html += '<span class="penalty-struct-tag pst-liable">' + l + '</span>'; });
          html += '</div>';
        }
        html += t + '</div>';
      });
      html += '</div>';
    }

    // ── 適用對象
    var appData = APPLICABILITY[r.name];
    if (appData) {
      html += '<div class="drawer-section"><h3>適用對象</h3>';
      html += '<div class="applicability-block">';
      if (appData.industries && appData.industries.length)
        appData.industries.forEach(function(ind) { html += '<span class="app-tag app-industry">' + ic('industry') + ' ' + ind + '</span>'; });
      if (appData.min_workers != null)
        html += '<span class="app-tag app-size">' + ic('people') + ' ' + appData.min_workers + ' 人以上</span>';
      if (appData.risk_class && appData.risk_class.length)
        appData.risk_class.forEach(function(rc) { html += '<span class="app-tag app-risk">' + ic('warning') + ' ' + rc + '</span>'; });
      html += '</div>';
      if (appData.notes) html += '<div class="app-note">' + appData.notes + '</div>';
      html += '</div>';
    }

    // ── 稽查重點
    var ifData = INSPECTION_FOCUS[r.name];
    if (ifData) {
      var IM = INSPECTION_META;
      html += '<div class="drawer-section"><h3>' + ic('inspect') + ' 稽查重點</h3>';
      html += '<div class="inspect-rank"><span class="inspect-rank-dot"></span>' + IM.year + ' 年處分件數第 ' + ifData.rank + ' 名・' +
        ifData.cases.toLocaleString() + ' 案（占 ' + ifData.share + '%）</div>';
      if (ifData.focus_articles && ifData.focus_articles.length) {
        var artBase2 = r.pcode ? 'https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=' + r.pcode + '&flno=' : '';
        html += '<div class="inspect-sub">最常被處分的條文</div><div style="margin:4px 0 8px;display:flex;flex-wrap:wrap;gap:4px">';
        ifData.focus_articles.forEach(function(no) {
          var n = (ifData.article_cases || {})[no], label = '第' + no + '條' + (n ? ' <small>' + n + ' 案</small>' : '');
          html += artBase2
            ? '<a href="' + artBase2 + encodeURIComponent(no) + '" target="_blank" rel="noopener" class="art-chip art-chip-penalty" style="font-size:0.6875rem">' + label + '</a>'
            : '<span class="art-chip art-chip-penalty" style="font-size:0.6875rem">' + label + '</span>';
        });
        html += '</div>';
      }
      if (ifData.violations && ifData.violations.length) {
        html += '<div class="inspect-sub">常見缺失（處分書原文）</div><ul class="inspect-violations">';
        ifData.violations.forEach(function(v) {
          html += '<li><b>第' + v.art + '條</b> ' + _escHtml(v.text) + ' <small>（' + v.cases + ' 案）</small></li>';
        });
        html += '</ul>';
      }
      html += '<details class="note note-sm"><summary>' + ic('info') + ' 資料來源與統計方式</summary><div>' +
        _escHtml(IM.source_name || '') + '，依處分日期統計 ' + IM.year + ' 年共 ' + (IM.cases || 0).toLocaleString() + ' 案。' +
        (IM.basis_laws && IM.basis_laws.length ? '同時引用' + IM.basis_laws.join('、') + '與其他法規時，前者只是處罰依據，不重複計入。' : '') +
        '常見缺失取自只引用單一條文之處分書中最常見的寫法。' +
        (IM.dataset_url ? ' <a href="' + IM.dataset_url + '" target="_blank" rel="noopener">開放資料 ' + ic('external') + '</a>' : '') +
        '（統計日 ' + (IM.fetched || '—') + '）</div></details>';
      html += '</div>';
    }

    // ── 對應標準（CNS/ISO）
    var stdList = CNS_ISO[r.name];
    if (stdList && stdList.length) {
      html += '<div class="drawer-section"><h3>對應國際標準</h3><div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:2px">';
      stdList.forEach(function(s) {
        html += '<span class="std-chip"><strong>' + s.code + '</strong>'
          + (s.title ? ' <span class="std-chip-title">· ' + s.title + '</span>' : '')
          + '</span>';
      });
      html += '</div></div>';
    }

    // 條文索引（①章節分組 ②罰則標色 ③tooltip預覽 ④搜尋 ⑤多選複製）
    if (r.articles && r.articles.length > 0) {
      var delArts = (r.deleted_articles && r.deleted_articles.length) ? r.deleted_articles : [];
      var penaltySet = new Set((r.penalty_articles || []).map(function(pa) { return pa.no; }));
      var addedSet  = new Set((r.latest_revision && r.latest_revision.added) ? r.latest_revision.added : []);
      var previews = artPreviews(r);
      var cntLabel = r.articles.length + ' 條有效' + (delArts.length ? '（' + delArts.length + ' 條已刪除）' : '');
      html += '<div class="drawer-section">';
      html += '<h3>條文索引（共 ' + cntLabel + '）</h3>';
      // ④ 搜尋工具列
      html += '<div class="art-index-toolbar">';
      html += '<input class="art-search" id="art-srch" type="text" placeholder="搜尋條號或條文內容…" autocomplete="off">';
      html += '<button class="art-copy-btn" id="art-ms-btn" title="切換多選模式後點擊條文可批次複製引用">' + ic('multi-select') + ' 多選</button>';
      html += '<button class="art-copy-btn" id="art-cp-btn" style="display:none">複製引用（<span id="art-sel-cnt">0</span>）</button>';
      html += '</div>';
      // ②③ chip 產生函式（用 data-prev 取代 title，手機也能展開預覽）
      function _mkChip(no) {
        var cls = 'art-chip' + (penaltySet.has(no) ? ' art-chip-penalty' : addedSet.has(no) ? ' art-chip-added' : '');
        var prev = previews[no] ? previews[no].replace(/"/g,'&quot;') : '';
        var dprev = prev ? ' data-prev="' + prev + '"' : '';
        var href = artBase ? artBase + encodeURIComponent(no) : '';
        return href
          ? '<a href="' + href + '" target="_blank" rel="noopener" class="' + cls + '" data-artno="' + no + '"' + dprev + '>第' + no + '條</a>'
          : '<span class="' + cls + '" data-artno="' + no + '"' + dprev + '>第' + no + '條</span>';
      }
      html += '<div id="art-chips-wrap">';
      // ① 章節分組 or 平鋪
      if (r.chapters && r.chapters.length > 0) {
        r.chapters.forEach(function(ch) {
          html += '<div class="art-chapter-group">';
          html += '<div class="art-chapter-hd">' + ch.title + '</div>';
          html += '<div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:6px">';
          ch.articles.forEach(function(no) { html += _mkChip(no); });
          html += '</div></div>';
        });
      } else {
        html += '<div style="display:flex;flex-wrap:wrap;gap:6px;max-height:200px;overflow-y:auto;padding:2px 0">';
        r.articles.forEach(function(no) { html += _mkChip(no); });
        html += '</div>';
      }
      html += '</div>';
      if (delArts.length > 0) {
        html += '<details class="deleted-arts-section" style="margin-top:6px">';
        html += '<summary class="deleted-arts-toggle">已刪除條文（' + delArts.length + ' 條）</summary>';
        html += '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;padding:2px 0">';
        delArts.forEach(function(no) {
          html += artBase
            ? '<a href="' + artBase + encodeURIComponent(no) + '" target="_blank" rel="noopener" class="art-chip art-chip-deleted">第' + no + '條</a>'
            : '<span class="art-chip art-chip-deleted">第' + no + '條</span>';
        });
        html += '</div></details>';
      }
      // 條文預覽卡（點擊 chip 後顯示內容；手機友善）
      html += '<div class="art-preview-card" id="art-prev-card" style="display:none">' +
        '<button class="apv-close icon-only" id="apv-close-btn" aria-label="關閉預覽">' + ic('close') + '</button>' +
        '<span class="apv-no" id="apv-no"></span>' +
        '<div class="apv-text" id="apv-text"></div>' +
        (artBase ? '<a class="apv-link" id="apv-link" href="#" target="_blank" rel="noopener">開啟全文頁面 ↗</a>' : '') +
        '</div>';
      html += '</div>';
    }

    // 函釋查詢連結（連至勞動法令查詢系統）
    var interpUrl = 'https://laws.mol.gov.tw/FLAW/FLAWQRY01-1.aspx?kw=' + encodeURIComponent(r.name);
    html += '<div style="margin:6px 0 12px">' +
      '<a href="' + interpUrl + '" target="_blank" rel="noopener" class="interp-link">' + ic('book') + ' 查詢函釋解釋令</a>' +
      '</div>';

    // 全文按鈕
    html += '<a href="' + r.source + '" target="_blank" rel="noopener" class="drawer-fulllink">開啟全文頁面 ↗</a>';

    // 合規稽核 Checklist
    var ckItems = CHECKLISTS[r.name];
    if (ckItems && ckItems.length > 0) {
      var ckState = (state.checklists && state.checklists[r.name]) || {};
      var doneCount = Object.keys(ckState).filter(function(k) { return ckState[k]; }).length;
      var pct = Math.round(doneCount / ckItems.length * 100);
      html += '<div class="drawer-section checklist-section">' +
        '<h3>合規稽核 Checklist <span>' + doneCount + '/' + ckItems.length + ' 完成 (' + pct + '%)</span></h3>' +
        '<div class="ck-progress"><div class="ck-progress-bar" style="width:' + pct + '%"></div></div>';
      ckItems.forEach(function(item, idx) {
        var cid = 'ck_' + idx;
        var done = !!ckState[idx];
        html += '<div class="ck-item' + (done ? ' done' : '') + '" id="ckrow_' + idx + '">' +
          '<input type="checkbox" id="' + cid + '" class="ck-input" data-idx="' + idx + '"' + (done ? ' checked' : '') + '>' +
          '<label for="' + cid + '">' + item + '</label></div>';
      });
      html += '</div>';
    }

    // 修正草案預告
    var drs = draftsOf(r.name);
    if (drs.length) {
      var lastDone = drs.find(function(d) { return !_draftOpen(d) && r.date && r.date >= (d.publish || ''); });
      html += '<div class="drawer-section"><h3>修正草案預告（' + drs.length + '）</h3>' + drs.map(function(d) {
        return '<div class="draft-card"><div class="draft-title">' + _escHtml(d.title.replace(/^.*?公告[：:]/, '')) + '</div>' +
          '<div class="draft-meta">' + draftStatusHtml(d, r, d === lastDone) + '<span>公告 ' + (d.publish || '—') + '</span><span>意見截止 ' + (d.offline || '—') + '</span></div>' +
          '<div class="draft-links"><a href="' + d.url + '" target="_blank" rel="noopener">前往公共政策平台 ↗</a></div></div>';
      }).join('') + '</div>';
    }

    // 相關職災案例（依災害類型對應）
    var cs = casesOf(r.name);
    if (cs.length) {
      html += '<div class="drawer-section"><h3>相關職災案例（' + cs.length + '）</h3>' +
        '<div class="diff-head">職安署職災案例宣導中，災害類型以本法規為主要對應法規者。</div><ul class="case-list">' +
        cs.slice(0, 6).map(function(n) {
          return '<li><span class="badge badge-red">' + n.hazard + '</span><a href="' + n.link + '" target="_blank" rel="noopener">' + _escHtml(n.title) + '</a><span class="case-date">' + n.date + '</span></li>';
        }).join('') + '</ul>' +
        (cs.length > 6 ? '<button type="button" class="art-copy-btn" id="case-more">在最新動態查看全部 ' + cs.length + ' 則</button>' : '') + '</div>';
    }

    document.getElementById("drawer-body").innerHTML = html;
    var caseMore = document.getElementById('case-more');
    if (caseMore) caseMore.onclick = function() { closeDrawer(); showCasesForLaw(r.name); };
    if (LAW_DIFF_FULL) _bindDiff(r);
    else if (lawDiffCount(r)) ensureLawDiffs(function(ok) {
      var w = document.getElementById('diff-wrap');
      if (!w || _drawerLaw !== r) return;
      if (ok) { w.innerHTML = _diffSectionHtml(r); _bindDiff(r); }
      else w.querySelector('.diff-head').textContent = DIFF_LOAD_FAIL;
    });
    _bindHist(r);

    // 綁定 checklist 事件（避免 onclick 字串的引號問題）
    var ckInputs = document.querySelectorAll('#drawer-body .ck-input');
    ckInputs.forEach(function(inp) {
      inp.onchange = function() { toggleCheck(r.name, +inp.dataset.idx, inp.checked); };
    });

    // ─── 條文索引互動（①-⑤）────────────────────────────────────
    (function() {
      var msBtn  = document.getElementById('art-ms-btn');
      var cpBtn  = document.getElementById('art-cp-btn');
      var srch   = document.getElementById('art-srch');
      var wrap   = document.getElementById('art-chips-wrap');
      var cntEl  = document.getElementById('art-sel-cnt');
      var multiMode = false;
      var sel = new Set();
      function showToast(msg) {
        var t = document.getElementById('clip-toast');
        if (!t) return;
        t.textContent = msg;
        t.classList.add('show');
        setTimeout(function() { t.classList.remove('show'); }, 2200);
      }
      // ⑤ 多選切換
      if (msBtn) msBtn.onclick = function() {
        multiMode = !multiMode;
        msBtn.classList.toggle('active', multiMode);
        cpBtn.style.display = multiMode ? '' : 'none';
        if (!multiMode) {
          sel.clear();
          wrap && wrap.querySelectorAll('.art-chip.art-selected').forEach(function(c) { c.classList.remove('art-selected'); });
          if (cntEl) cntEl.textContent = '0';
        }
      };
      // ⑤ 複製所選引用
      if (cpBtn) cpBtn.onclick = function() {
        if (!sel.size) return;
        var sorted = [...sel].sort(function(a,b) {
          var na = parseFloat(a), nb = parseFloat(b);
          return isNaN(na) || isNaN(nb) ? a.localeCompare(b) : na - nb;
        });
        var txt = r.name + '第' + sorted.join('條、第') + '條';
        navigator.clipboard.writeText(txt)
          .then(function() { showToast('已複製 ' + sel.size + ' 條引用'); })
          .catch(function() { showToast('複製失敗，請手動選取'); });
      };
      // ⑤ 委派點擊（多選模式攔截；普通模式顯示預覽卡）
      var prevCard = document.getElementById('art-prev-card');
      var apvNo = document.getElementById('apv-no');
      var apvText = document.getElementById('apv-text');
      var apvLink = document.getElementById('apv-link');
      var apvClose = document.getElementById('apv-close-btn');
      if (apvClose && prevCard) apvClose.onclick = function() { prevCard.style.display = 'none'; prevCard.dataset.artno = ''; };

      if (wrap) wrap.addEventListener('click', function(e) {
        var chip = e.target.closest('.art-chip');
        if (!chip || !chip.dataset.artno) return;
        if (multiMode) {
          e.preventDefault();
          var no = chip.dataset.artno;
          if (sel.has(no)) { sel.delete(no); chip.classList.remove('art-selected'); }
          else { sel.add(no); chip.classList.add('art-selected'); }
          if (cntEl) cntEl.textContent = sel.size;
          return;
        }
        // 普通模式：有預覽文字 → 顯示預覽卡（攔截導航）
        var prev = chip.dataset.prev || '';
        if (prev && prevCard) {
          var no = chip.dataset.artno;
          if (prevCard.dataset.artno === no && prevCard.style.display !== 'none') {
            // 二次點擊同一條 → 開啟全文
            if (chip.href) window.open(chip.href, '_blank');
            prevCard.style.display = 'none'; prevCard.dataset.artno = '';
            return;
          }
          e.preventDefault();
          if (apvNo) apvNo.textContent = '第' + no + '條';
          if (apvText) apvText.textContent = prev;
          if (apvLink && chip.href) { apvLink.href = chip.href; apvLink.style.display = ''; }
          else if (apvLink) apvLink.style.display = 'none';
          prevCard.style.display = 'block';
          prevCard.dataset.artno = no;
          prevCard.scrollIntoView({behavior:'smooth', block:'nearest'});
        }
        // 無預覽 → 正常導航（連結繼續運作）
      });
      // ④ 條號/內容搜尋
      if (srch) srch.addEventListener('input', function() {
        var q = srch.value.trim().toLowerCase();
        wrap && wrap.querySelectorAll('.art-chip').forEach(function(c) {
          var noMatch = !q || (c.dataset.artno || '').includes(q);
          var prevMatch = q && (c.dataset.prev || '').toLowerCase().includes(q);
          c.style.display = (noMatch || prevMatch) ? '' : 'none';
        });
        wrap && wrap.querySelectorAll('.art-chapter-group').forEach(function(g) {
          var vis = [...g.querySelectorAll('.art-chip')].filter(function(c) { return c.style.display !== 'none'; }).length;
          g.style.display = vis ? '' : 'none';
        });
      });
    })();

    document.getElementById("law-drawer").classList.add("open");
    document.getElementById("drawer-overlay").classList.add("open");
    document.body.style.overflow = "hidden";

    // 記錄查看時間（供訂閱通知判斷）
    if (!state.lawLastSeen) state.lawLastSeen = {};
    if (r.date) { state.lawLastSeen[r.name] = r.date; }

    // 標記已讀
    if (!state.readLaws) state.readLaws = {};
    var wasUnread = !state.readLaws[r.name];
    state.readLaws[r.name] = true;
    save();
    if (wasUnread) {
      document.querySelectorAll('.law-unread').forEach(function(tr) {
        var btn = tr.querySelector('.rname-btn');
        if (btn && _regRows[+btn.dataset.idx] && _regRows[+btn.dataset.idx].name === r.name) {
          tr.classList.remove('law-unread');
          var dot = tr.querySelector('.unread-dot');
          if (dot) dot.remove();
        }
      });
      updateUnreadLawCount();
    }
  }

  // 抽屜展開／收合（電腦版），偏好記在瀏覽器
  function _setDrawerExpanded(on) {
    document.getElementById("law-drawer").classList.toggle("expanded", on);
    var b = document.getElementById("drawer-expand");
    b.title = on ? "收合" : "展開"; b.setAttribute("aria-label", b.title);
    b.innerHTML = ic(on ? 'collapse' : 'expand');
  }
  function toggleDrawerExpand() {
    var on = !document.getElementById("law-drawer").classList.contains("expanded");
    _setDrawerExpanded(on);
    try { localStorage.setItem("osh_drawer_expanded", on ? "1" : ""); } catch (e) {}
  }
  try { _setDrawerExpanded(localStorage.getItem("osh_drawer_expanded") === "1"); } catch (e) {}

  function closeDrawer() {
    if (/^#law=/.test(location.hash)) try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    document.getElementById("law-drawer").classList.remove("open");
    document.getElementById("drawer-overlay").classList.remove("open");
    document.body.style.overflow = "";
  }

  function updateUnreadLawCount() {
    if (!state.readLaws) state.readLaws = {};
    var count = REGISTRY.filter(function(r) {
      return (isNewLaw(r) || isRecent(r.date) || isRecent3m(r.date)) && !state.readLaws[r.name];
    }).length;
    var up = document.getElementById('upcoming-count');
    if (up) up.textContent = REGISTRY.filter(function(r) { return r.effective; }).length || '';
    var dc = document.getElementById('detected-count');
    if (dc) dc.textContent = REGISTRY.filter(isDetectedRecent).length || '';
    var el = document.getElementById('unread-law-count');
    if (el) el.textContent = count > 0 ? count : '';
    var btn = document.getElementById('markAllReadBtn');
    if (btn) btn.style.display = count > 0 ? '' : 'none';
  }

  function markAllLawsRead() {
    if (!state.readLaws) state.readLaws = {};
    REGISTRY.forEach(function(r) { state.readLaws[r.name] = true; });
    save();
    renderRegistry();
  }

  // 手機 drawer：overlay touchstart + 右滑手勢關閉
  (function() {
    var ov = document.getElementById('drawer-overlay');
    ov.addEventListener('touchstart', function() { closeDrawer(); }, {passive:true});
    var drw = document.getElementById('law-drawer');
    var _tsX = 0;
    drw.addEventListener('touchstart', function(e) { _tsX = e.touches[0].clientX; }, {passive:true});
    drw.addEventListener('touchend', function(e) {
      if (e.changedTouches[0].clientX - _tsX > 80) closeDrawer();
    }, {passive:true});
  })();

  // ⑥ 鍵盤快捷鍵（j/k 上下、s 收藏、o 開啟、m 已讀、? 說明、Esc 關閉）
  var focusedItemIdx = -1;
  function getFocusItems() { return [...document.querySelectorAll('#newsList .item')]; }
  function setItemFocus(idx) {
    var items = getFocusItems();
    if (!items.length) return;
    focusedItemIdx = Math.max(0, Math.min(idx, items.length - 1));
    items.forEach(function(el, i) { el.classList.toggle('focused', i === focusedItemIdx); });
    items[focusedItemIdx].scrollIntoView({behavior:'smooth', block:'nearest'});
  }
  document.addEventListener("keydown", function(e) {
    var tag = document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    var kbdModal = document.getElementById('kbd-modal');
    if (e.key === 'Escape') {
      kbdModal.classList.remove('open');
      document.getElementById('compare-modal').classList.remove('open');
      closeDrawer();
      document.querySelectorAll('.board-dropdown').forEach(function(d) { d.remove(); });
      return;
    }
    if (e.key === '?') { kbdModal.classList.add('open'); return; }
    var items = getFocusItems();
    if (!items.length) return;
    if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); setItemFocus(focusedItemIdx + 1); return; }
    if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); setItemFocus(Math.max(0, focusedItemIdx - 1)); return; }
    if (focusedItemIdx < 0) return;
    var cur = items[focusedItemIdx];
    if (e.key === 's') { var sb = cur.querySelector('[data-act="star"]'); if (sb) sb.click(); }
    else if (e.key === 'o' || e.key === 'Enter') { var a = cur.querySelector('h3 a'); if (a) window.open(a.href, '_blank'); }
    else if (e.key === 'm') { var rb = cur.querySelector('[data-act="read"]'); if (rb) rb.click(); }
    else if (e.key === 'r') { var rlb = cur.querySelector('[data-act="rl"]'); if (rlb) rlb.click(); }
    else if (e.key === 'S') { var curItem = NEWS.find(function(n) { return idOf(n) === cur.dataset.id; }); if (curItem) shareItem(curItem); }
  });

  function renderDirectives() {
    document.getElementById("directiveBody").innerHTML = DIRECTIVES.map(r => {
      const badge = isRecent(r.date) ? '<span class="badge badge-gray">近 1 年修正</span>' : "";
      return '<tr>' +
        '<td data-label="名稱" class="rname"><div class="rname-line"><span>' + r.name + '</span>' + badge + '</div></td>' +
        '<td data-label="位階"><span class="tier-tag ' + r.tier + '">' + TIER_LABEL[r.tier] + '</span></td>' +
        '<td data-label="修正日期" class="rdate">' + (r.date || "待確認") + (r.note ? " (" + r.note + ")" : "") + '</td>' +
        '<td data-label="來源"><a class="src-link" href="' + r.source + '" target="_blank" rel="noopener">查看<i data-ic="external" aria-hidden="true"></i></a></td>' +
        '</tr>';
    }).join("");
  }

  function jumpToLaw(name) {
    switchTab("registry");
    catFilter = "all"; lawFilter = "all"; sortMode = "date";
    document.querySelectorAll(".cat-btn").forEach(function(b, i) { b.classList.toggle("active", i === 0); });
    document.querySelectorAll("[data-lawfilter]").forEach(function(b) { b.classList.toggle("active", b.dataset.lawfilter === "all"); });
    document.querySelectorAll("[data-sort]").forEach(function(b) { b.classList.toggle("active", b.dataset.sort === "date"); });
    document.getElementById("lawSearch").value = name;
    renderRegistry();
    window.scrollTo({top: 0, behavior: "smooth"});
  }

  function renderScenarios() {
    saveUiPrefs();
    const grid = document.getElementById("scenarioGrid");
    SCENARIOS.forEach(function(s) {
      const card = document.createElement("div");
      card.className = "scenario-card";
      const lawItems = s.laws.map(function(l) {
        return '<li><button class="law-link" data-law="' + l.replace(/"/g,'&quot;') +
          '" onclick="event.stopPropagation();jumpToLaw(this.dataset.law)">→ ' + l + '</button></li>';
      }).join("");
      card.innerHTML =
        '<div class="sc-head">' +
          ic(s.icon, 'sc-icon') +
          '<div class="sc-body">' +
            '<div class="sc-title-row">' +
              '<span class="sc-title">' + s.name + '</span>' +
              '<span class="sc-law-count">' + s.laws.length + ' 部法規</span>' +
              '<span class="sc-chevron">▼</span>' +
            '</div>' +
            '<div class="sc-desc">' + s.desc + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="sc-laws-panel">' +
          '<div class="sc-laws-inner">' +
            '<ul class="scenario-laws">' + lawItems + '</ul>' +
          '</div>' +
        '</div>';
      card.addEventListener("click", function(e) {
        if (!e.target.closest(".sc-laws-panel")) {
          this.classList.toggle("open");
        }
      });
      grid.appendChild(card);
    });
  }

  document.querySelectorAll("[data-filter]").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("[data-filter]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active"); newsFilter = btn.dataset.filter;
      currentBoard = null;
      renderBoardArea();
      renderNews();
    };
  });
  document.querySelectorAll("[data-srctype]").forEach(btn => {
    btn.onclick = () => {
      const t = btn.dataset.srctype;
      if (srcTypeFilter.has(t)) {
        srcTypeFilter.delete(t);
        btn.classList.remove("active");
      } else {
        srcTypeFilter.add(t);
        btn.classList.add("active");
      }
      renderNews();
    };
  });
  document.querySelectorAll("[data-lawfilter]").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("[data-lawfilter]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active"); lawFilter = btn.dataset.lawfilter; registryPage = 1; renderRegistry();
    };
  });
  document.querySelectorAll("[data-sort]").forEach(btn => {
    btn.onclick = () => {
      sortMode = btn.dataset.sort;
      document.querySelectorAll("[data-sort]").forEach(b => b.classList.toggle("active", b.dataset.sort === sortMode));
      registryPage = 1; renderRegistry();
    };
  });
  document.querySelectorAll("[data-regview]").forEach(btn => {
    btn.onclick = () => {
      regViewMode = btn.dataset.regview;
      document.querySelectorAll("[data-regview]").forEach(b => b.classList.toggle("active", b.dataset.regview === regViewMode));
      registryPage = 1; renderRegistry();
    };
  });
  var _newsDebounce, _lawDebounce;
  document.getElementById("newsSearch").addEventListener("input", function() {
    clearTimeout(_newsDebounce);
    _newsDebounce = setTimeout(renderNews, 200);
  });
  document.getElementById("lawSearch").addEventListener("input", function() {
    clearTimeout(_lawDebounce);
    registryPage = 1;
    _lawDebounce = setTimeout(renderRegistry, 200);
  });
  // ─── 完整條文全文（搜尋時才載入 fulltext.json）──────────────
  var FT = null, _ftState = '';
  // 條文預覽（前 200 字）：從全文取，全文尚未載入時回傳空物件
  function artPreviews(r) {
    var a = FT && FT[r.name], o = {};
    if (a) Object.keys(a).forEach(function(k) { o[k] = a[k].slice(0, 200); });
    return o;
  }
  function _fillDrawerPreviews() {
    if (!_drawerLaw) return;
    var pv = artPreviews(_drawerLaw);
    document.querySelectorAll('#drawer-body .art-chip[data-artno]').forEach(function(c) { if (pv[c.dataset.artno]) c.dataset.prev = pv[c.dataset.artno]; });
  }
  function ensureFulltext() {
    if (FT || _ftState) return;
    _ftState = 'loading';
    fetch('fulltext.json').then(function(res) { if (!res.ok) throw new Error(res.status); return res.json(); })
      .then(function(d) {
        FT = d; _ftState = 'ok'; renderRegistry(); _fillDrawerPreviews();
        if (document.getElementById('compare-modal').classList.contains('open')) renderCompare();
      })
      .catch(function() { _ftState = 'failed'; });
  }

  // ─── 罰則總覽表 ──────────────────────────────────────────────
  var _penSort = {key: 'fine_max', dir: -1};
  var _penList = [];
  function _renderPenaltyView(rows) {
    var list = [];
    rows.forEach(function(r) { (r.penalty_articles || []).forEach(function(pa) { list.push({r: r, pa: pa}); }); });
    var k = _penSort.key, dir = _penSort.dir;
    var val = {
      law: function(x) { return x.r.name; },
      no: function(x) { return parseFloat(String(x.pa.no).replace('-', '.')) || 0; },
      fine_max: function(x) { return x.pa.fine_max; },
      fine_min: function(x) { return x.pa.fine_min; }
    }[k];
    list.sort(function(a, b) {
      var va = val(a), vb = val(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1; if (vb == null) return -1;
      var c = typeof va === 'string' ? va.localeCompare(vb, 'zh-Hant') : va - vb;
      return c * dir || a.r.name.localeCompare(b.r.name, 'zh-Hant');
    });
    _penList = list;
    document.getElementById("registryMeta").textContent =
      "罰則表：" + new Set(list.map(function(x) { return x.r.name; })).size + " 部法規、" + list.length + " 條罰則條文（點欄位標題排序，點列可開啟法規）";
    function th(label, key) {
      var on = _penSort.key === key;
      return '<th data-pk="' + key + '" class="pen-th' + (on ? ' on' : '') + '">' + label + (on ? (dir < 0 ? ' ▾' : ' ▴') : '') + '</th>';
    }
    var html = '<div class="table-scroll"><table class="pen-table"><thead><tr>' +
      th('法規', 'law') + th('條號', 'no') + th('罰鍰（萬元）', 'fine_max') + '<th>刑責</th><th class="pen-opt">按次</th><th class="pen-opt">對象</th><th class="pen-text">條文摘要</th></tr></thead><tbody>';
    html += list.map(function(x, i) {
      var pa = x.pa;
      var fine = pa.fine_max ? (pa.fine_min ? pa.fine_min + '～' + pa.fine_max : '≤ ' + pa.fine_max) : '—';
      var t = _escHtml((pa.text || '').replace(/\s+/g, ' ')).slice(0, 90);
      return '<tr data-pi="' + i + '"><td class="pen-law">' + _escHtml(x.r.name) + '</td><td class="pen-no">第' + _escHtml(pa.no) + '條</td>' +
        '<td class="pen-fine">' + fine + '</td><td>' + (pa.criminal ? _escHtml(pa.criminal) : '—') + '</td>' +
        '<td class="pen-opt">' + (pa.repeated ? '按次' : '') + '</td><td class="pen-opt">' + (pa.liable || []).map(_escHtml).join('、') + '</td>' +
        '<td class="pen-text">' + t + (pa.text && pa.text.length > 90 ? '…' : '') + '</td></tr>';
    }).join('');
    html += '</tbody></table></div>';
    if (!list.length) html = '<div class="diff-head">目前篩選條件下沒有罰則條文。</div>';
    var box = document.getElementById('penaltyView');
    box.innerHTML = html;
    box.querySelectorAll('.pen-th').forEach(function(h) {
      h.onclick = function() {
        var nk = h.dataset.pk;
        _penSort = {key: nk, dir: _penSort.key === nk ? -_penSort.dir : (nk === 'law' || nk === 'no' ? 1 : -1)};
        _renderPenaltyView(rows);
      };
    });
    box.querySelectorAll('tbody tr').forEach(function(tr) {
      tr.onclick = function() { openDrawer(_penList[+tr.dataset.pi].r); };
    });
  }

  // ─── 最近異動條文（跨法規彙整）───────────────────────────────
  function _isoDaysAgo(n) {
    var d = new Date(); d.setDate(d.getDate() - n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function _chgBodyHtml(changes, openFirst) {
    return changes.map(function(c, i) {
      var lab = CHG_LABEL[c.type];
      return '<details class="diff-card"' + (i < openFirst ? ' open' : '') + '><summary><div class="diff-sum"><span class="diff-no">第' + _escHtml(c.no) + '條</span>' +
        '<span class="chg-chip ' + lab[1] + '">' + lab[0] + '</span></div></summary><div class="diff-body">' + _segsHtml(c.segs) + '</div></details>';
    }).join('');
  }
  var _chgView = [];
  function renderChanges() {
    saveUiPrefs();
    if (!LAW_DIFF_FULL) {
      document.getElementById('changesList').innerHTML = '<div class="diff-head">載入條文異動資料中…</div>';
      ensureLawDiffs(function(ok) { if (ok) renderChanges(); else document.getElementById('changesList').innerHTML = '<div class="diff-head">' + DIFF_LOAD_FAIL + '</div>'; });
      return;
    }
    var days = +document.getElementById('chgDays').value, cat = document.getElementById('chgCat').value;
    var q = document.getElementById('chgSearch').value.trim();
    var cutoff = _isoDaysAgo(days);
    var list = REGISTRY.filter(function(r) {
      return r.date && r.date >= cutoff && (cat === 'all' || r.cat === cat) && lawDiffCount(r);
    }).map(function(r) {
      var ch = lawChanges(r);
      if (q) ch = ch.filter(function(c) { return c.segs.map(function(s) { return s[1]; }).join('').includes(q) || ('第' + c.no + '條').includes(q); });
      return {r: r, ch: ch};
    }).filter(function(x) { return x.ch.length; }).sort(function(a, b) { return b.r.date.localeCompare(a.r.date) || a.r.name.localeCompare(b.r.name, 'zh-Hant'); });
    _chgView = list;
    var total = list.reduce(function(n, x) { return n + x.ch.length; }, 0);
    document.getElementById('chgMeta').textContent = '近 ' + days + ' 天：' + list.length + ' 部法規、' + total + ' 條異動' + (q ? '（符合「' + q + '」）' : '');
    var box = document.getElementById('changesList');
    if (!list.length) {
      box.innerHTML = '<div class="diff-head">此期間沒有可顯示的條文異動。（僅涵蓋官方資料庫有前版可供比對的法規）</div>';
      return;
    }
    box.innerHTML = list.map(function(x, i) {
      return '<details class="diff-card chg-law" data-i="' + i + '"' + (q ? ' open' : '') + '><summary><div class="diff-sum">' +
        '<span class="diff-no">' + _escHtml(x.r.name) + '</span><span class="chg-date">' + x.r.date + '</span>' +
        (x.r.status === '未生效' ? '<span class="status-pending">未生效</span>' : '') + _chgCountChips(x.ch) +
        '<button type="button" class="art-copy-btn chg-open" data-i="' + i + '">開啟法規 ↗</button></div></summary>' +
        '<div class="hist-step-body">' + (q ? _chgBodyHtml(x.ch, 99) : '') + '</div></details>';
    }).join('');
  }
  (function() {
    var box = document.getElementById('changesList');
    box.addEventListener('toggle', function(e) {
      var d = e.target;
      if (!d.classList || !d.classList.contains('chg-law') || !d.open) return;
      var body = d.querySelector('.hist-step-body');
      if (body && !body.innerHTML) body.innerHTML = _chgBodyHtml(_chgView[+d.dataset.i].ch, 2);
    }, true);
    box.addEventListener('click', function(e) {
      var b = e.target.closest('.chg-open');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      openDrawer(_chgView[+b.dataset.i].r);
    });
    var cs = document.getElementById('chgCat');
    CATEGORIES.forEach(function(c) { var o = document.createElement('option'); o.value = c; o.textContent = c; cs.appendChild(o); });
    ['chgDays', 'chgCat'].forEach(function(id) { document.getElementById(id).addEventListener('change', renderChanges); });
    var t = null;
    document.getElementById('chgSearch').addEventListener('input', function() { clearTimeout(t); t = setTimeout(renderChanges, 250); });
  })();

  // ─── 修法預告草案 ────────────────────────────────────────────
  function _draftLaw(title) {
    var m = title.match(/「([^」]+)」/) || title.match(/預告(.+?)(?:部分條文|修正草案|條文草案|草案)/);
    var nm = m ? m[1].trim() : '';
    return nm ? REGISTRY.find(function(r) { return r.name === nm; }) : null;
  }
  function _draftOpen(d) { return !!d.offline && d.offline >= _isoDaysAgo(0); }
  function renderDrafts() {
    saveUiPrefs();
    var range = document.getElementById('draftRange').value, today = _isoDaysAgo(0);
    var cutoff = (range === 'open' || range === 'all') ? '' : _isoDaysAgo(+range);
    var list = DRAFTS.filter(function(d) { return range === 'open' ? _draftOpen(d) : (d.publish || '') >= cutoff; });
    list.sort(function(a, b) {
      var oa = _draftOpen(a), ob = _draftOpen(b);
      if (oa !== ob) return oa ? -1 : 1;
      return (b.publish || '').localeCompare(a.publish || '');
    });
    var openN = DRAFTS.filter(_draftOpen).length;
    document.getElementById('draftMeta').textContent = '共 ' + list.length + ' 筆' + (openN ? '，其中 ' + openN + ' 筆預告中' : '');
    var box = document.getElementById('draftList');
    if (!list.length) {
      box.innerHTML = '<div class="diff-head">' + (range === 'open' ? '目前沒有預告中的職安相關草案。' : '此期間沒有預告資料。') + '</div>';
      return;
    }
    box.innerHTML = list.map(function(d, i) {
      var law = _draftLaw(d.title), st;
      if (_draftOpen(d)) {
        var left = Math.round((new Date(d.offline) - new Date(today)) / 86400000);
        st = '<span class="draft-st open">預告中・' + (left > 0 ? '剩 ' + left + ' 天' : '今日截止') + '</span>';
      } else if (law && law.date && law.date >= d.publish) {
        st = '<span class="draft-st done">預告後法規已於 ' + law.date + ' 修正</span>';
      } else {
        st = '<span class="draft-st end">預告期已結束</span>';
      }
      var title = _escHtml(d.title.replace(/^.*?公告[：:]/, ''));
      return '<div class="draft-card"><div class="draft-title">' + title + '</div>' +
        '<div class="draft-meta">' + st + '<span>' + _escHtml(d.org || '') + '</span><span>公告 ' + (d.publish || '—') + '</span><span>意見截止 ' + (d.offline || '—') + '</span></div>' +
        '<div class="draft-links"><a href="' + d.url + '" target="_blank" rel="noopener">前往公共政策平台 ↗</a>' +
        (law ? '<button type="button" class="art-copy-btn draft-open" data-i="' + i + '">開啟法規</button>' : '') + '</div></div>';
    }).join('');
    box.querySelectorAll('.draft-open').forEach(function(b) {
      b.onclick = function() { openDrawer(_draftLaw(list[+b.dataset.i].title)); };
    });
  }
  (function() {
    var openN = DRAFTS.filter(_draftOpen).length;
    document.getElementById('draftBadge').textContent = openN ? ' ' + openN : '';
    document.querySelectorAll('[data-chgmode]').forEach(function(b) {
      b.onclick = function() {
        document.querySelectorAll('[data-chgmode]').forEach(function(x) { x.classList.toggle('active', x === b); });
        var drafts = b.dataset.chgmode === 'drafts';
        document.getElementById('chgPaneChanges').style.display = drafts ? 'none' : '';
        document.getElementById('chgPaneDrafts').style.display = drafts ? '' : 'none';
        if (drafts) renderDrafts(); else renderChanges();
      };
    });
    document.getElementById('draftRange').addEventListener('change', renderDrafts);
  })();

  function switchTab(tabName) {
    document.querySelectorAll(".sidebar-btn, .bottom-nav button").forEach(function(b) {
      b.classList.toggle("active", b.dataset.tab === tabName);
    });
    document.querySelectorAll(".tabpanel").forEach(function(p) {
      p.classList.remove("active");
    });
    document.getElementById("tab-" + tabName).classList.add("active");
    saveUiPrefs();
    if (tabName === "changes") {
      if (document.getElementById('chgPaneDrafts').style.display === 'none') renderChanges(); else renderDrafts();
    }
  }
  document.querySelectorAll(".sidebar-btn, .bottom-nav button").forEach(function(btn) {
    btn.addEventListener("click", function() { switchTab(this.dataset.tab); });
  });
  document.getElementById("scenarioSearch").addEventListener("input", function() {
    var q = this.value.trim();
    document.querySelectorAll(".scenario-card").forEach(function(card, i) {
      var s = SCENARIOS[i];
      var hit = !q || s.name.includes(q) || s.desc.includes(q) ||
                s.laws.some(function(l) { return l.includes(q); });
      card.style.display = hit ? "" : "none";
    });
  });

  // ① 法規關係圖譜（D3 force-directed）
  function renderGraph() {
    var el = document.getElementById("lawGraph");
    if (!el) return;
    if (!window.d3) {
      el.innerHTML = '<div style="padding:60px 40px;text-align:center;color:var(--ink-soft);line-height:2">'
        + '<div style="font-size:2.25rem;margin-bottom:12px">' + ic('view-graph') + '</div>'
        + '<div style="font-weight:600;color:var(--ink);margin-bottom:6px">D3.js 圖形庫尚未載入</div>'
        + '<div style="font-size:0.8125rem">瀏覽器可能封鎖外部 CDN。<br>請嘗試關閉 Tracking Prevention 或改用 Chrome / Firefox。</div>'
        + '</div>';
      return;
    }
    if (_graphSim) { _graphSim.stop(); _graphSim = null; }
    d3.select(el).selectAll("*").remove();
    el.style.position = "relative";

    var W = el.offsetWidth || 760, H = 580;

    // 分類色盤（對應 CATEGORIES）
    var catPal = {
      '管理制度':'#dc4b4b', '作業環境':'#e8813a', '職業衛生':'#c99a1a',
      '化學品安全':'#28a050', '機械設備':'#2a72e0', '特殊作業':'#7952c0',
      '營造工程':'#b040a0', '職業災害':'#3aa0d0'
    };

    // 建立資料
    var allLaws = REGISTRY.filter(function(r) { return r.articles && r.articles.length > 0; });
    var lawMap = {};
    allLaws.forEach(function(r) { lawMap[r.name] = r; });

    var seenLink = new Set();
    var linkData = [];
    allLaws.forEach(function(r) {
      if (!r.cross_refs) return;
      Object.keys(r.cross_refs).forEach(function(tgt) {
        if (!lawMap[tgt] || tgt === r.name) return;
        var key = [r.name, tgt].sort().join('||');
        if (!seenLink.has(key)) {
          seenLink.add(key);
          linkData.push({ source: r.name, target: tgt, val: r.cross_refs[tgt].length });
        }
      });
    });

    var connSet = new Set();
    linkData.forEach(function(l) { connSet.add(l.source); connSet.add(l.target); });

    function nodeR(d) { return Math.sqrt(d.arts) * 1.8 + 6; }

    function mkNodes(incIso) {
      return allLaws
        .filter(function(r) { return incIso || connSet.has(r.name); })
        .map(function(r) {
          return { id: r.name, arts: r.articles.length, cat: r.cat || '',
                   tier: r.tier || 'dir', iso: !connSet.has(r.name),
                   inspect: INSPECTION_FOCUS.hasOwnProperty(r.name), _r: r };
        });
    }

    // SVG
    var svg = d3.select(el).append("svg")
      .attr("width", "100%").attr("height", H).style("display","block");
    var zoom = d3.zoom().scaleExtent([0.05, 8]).on("zoom", function(e) { g.attr("transform", e.transform); });
    svg.call(zoom);
    var g = svg.append("g");
    var gLinks = g.append("g");
    var gNodes = g.append("g");

    // 控制列
    var ctrlDiv = d3.select(el).append("div")
      .style("position","absolute").style("top","8px").style("right","8px")
      .style("display","flex").style("gap","5px").style("z-index","10");
    function mkBtn(txt, tip) {
      return ctrlDiv.append("button").text(txt).attr("title", tip)
        .style("padding","3px 9px").style("font-size","11px").style("border","1px solid var(--border)")
        .style("border-radius","3px").style("background","var(--card)").style("cursor","pointer")
        .style("font-family","inherit").style("color","var(--ink-soft)");
    }
    var showIso = false;
    var isoBtn = mkBtn("+ 孤立節點", "顯示無交叉引用的法規節點");
    var fitBtn = mkBtn("⊡ 全覽", "縮放至全部節點");

    // 圖例
    var legG = svg.append("g").attr("transform","translate(10,10)");
    CATEGORIES.forEach(function(cat, i) {
      var row = legG.append("g").attr("transform","translate(0," + (i*16) + ")");
      row.append("circle").attr("r",5).attr("cx",5).attr("cy",0)
        .attr("fill", catPal[cat]||'var(--text-3)').attr("opacity",0.85);
      row.append("text").text(cat).attr("x",13).attr("dy","0.35em")
        .attr("font-size",10).attr("fill","var(--ink-soft)").attr("font-family","inherit");
    });
    // 圖例 - 稽查重點
    var legBot = svg.append("g").attr("transform","translate(10," + (CATEGORIES.length*16+18) + ")");
    legBot.append("circle").attr("r",6).attr("cx",5).attr("cy",0)
      .attr("fill","none").attr("stroke","var(--danger)").attr("stroke-width",2).attr("stroke-dasharray","4,2");
    legBot.append("text").text("稽查重點法規").attr("x",14).attr("dy","0.35em")
      .attr("font-size",10).attr("fill","var(--danger)").attr("font-family","inherit");

    function fitView() {
      var b = gNodes.node().getBBox();
      if (!b || b.width < 1) return;
      var pad = 50;
      var sc = Math.min((W-pad*2)/(b.width||1), (H-pad*2)/(b.height||1), 2.5);
      var tx = W/2 - sc*(b.x + b.width/2);
      var ty = H/2 - sc*(b.y + b.height/2);
      svg.transition().duration(450).call(zoom.transform, d3.zoomIdentity.translate(tx,ty).scale(sc));
    }

    function redraw(incIso) {
      if (_graphSim) { _graphSim.stop(); _graphSim = null; }
      gLinks.selectAll("*").remove();
      gNodes.selectAll("*").remove();
      var nodes = mkNodes(incIso);
      var nmap = {};
      nodes.forEach(function(n) { nmap[n.id] = true; });
      var links = linkData.filter(function(l) { return nmap[typeof l.source==='object'?l.source.id:l.source] && nmap[typeof l.target==='object'?l.target.id:l.target]; });

      var sim = d3.forceSimulation(nodes)
        .force("link", d3.forceLink(links).id(function(d) { return d.id; }).distance(110).strength(0.45))
        .force("charge", d3.forceManyBody().strength(function(d) { return d.iso ? -40 : -300; }))
        .force("center", d3.forceCenter(W/2, H/2))
        .force("collide", d3.forceCollide(function(d) { return nodeR(d) + 14; }))
        .force("x", d3.forceX(W/2).strength(0.03))
        .force("y", d3.forceY(H/2).strength(0.03))
        .alphaDecay(0.022);
      _graphSim = sim;

      var link = gLinks.selectAll("line").data(links).join("line")
        .attr("stroke","var(--border)").attr("stroke-opacity",0.55)
        .attr("stroke-width", function(d) { return Math.min(4, Math.sqrt(d.val||1)+0.5); });

      var node = gNodes.selectAll("g").data(nodes).join("g").attr("cursor","pointer");
      node.call(d3.drag()
        .on("start", function(e,d) { if(!e.active) sim.alphaTarget(0.3).restart(); d.fx=d.x; d.fy=d.y; })
        .on("drag",  function(e,d) { d.fx=e.x; d.fy=e.y; })
        .on("end",   function(e,d) { if(!e.active) sim.alphaTarget(0); d.fx=null; d.fy=null; })
      );
      node.on("click", function(e,d) { openDrawer(d._r); });

      // 稽查重點外圈
      node.filter(function(d) { return d.inspect; })
        .append("circle")
        .attr("r", function(d) { return nodeR(d)+5; })
        .attr("fill","none").attr("stroke","var(--danger)").attr("stroke-width",2)
        .attr("stroke-dasharray","4,2").attr("opacity",0.85);

      node.append("circle")
        .attr("r", nodeR)
        .attr("fill", function(d) { return d.iso ? 'var(--text-3)' : (catPal[d.cat]||'var(--text-3)'); })
        .attr("opacity", function(d) { return d.iso ? 0.35 : 0.88; })
        .attr("stroke","var(--card)").attr("stroke-width",1.5);

      // 標籤（只顯示有連線的節點，最多12字）
      node.filter(function(d) { return !d.iso; })
        .append("text")
        .text(function(d) { return d.id.length > 12 ? d.id.slice(0,12)+'…' : d.id; })
        .attr("dy", function(d) { return nodeR(d)+13; })
        .attr("text-anchor","middle").attr("font-size",10).attr("font-family","inherit")
        .attr("fill","var(--ink)").attr("pointer-events","none")
        .attr("text-shadow","0 0 3px var(--card)");

      node.append("title").text(function(d) {
        return d.id + ' | 條文：' + d.arts + ' | 引用：' + (d._r.cross_refs ? Object.keys(d._r.cross_refs).length : 0) + ' 部法規 | 點擊開啟詳情';
      });

      sim.on("tick", function() {
        link.attr("x1",function(d) { return d.source.x; }).attr("y1",function(d) { return d.source.y; })
            .attr("x2",function(d) { return d.target.x; }).attr("y2",function(d) { return d.target.y; });
        node.attr("transform",function(d) { return "translate("+d.x+","+d.y+")"; });
      });
      sim.on("end", function() { fitView(); });
    }

    isoBtn.on("click", function() {
      showIso = !showIso;
      isoBtn.text(showIso ? "- 孤立節點" : "+ 孤立節點");
      redraw(showIso);
    });
    fitBtn.on("click", fitView);

    redraw(false);
  }

  // ─── 資料來源狀態面板 ──────────────────────────────────────────
  (function initDataStatus() {
    var worst = HEALTH.some(function(h) { return h.status === 'fail'; }) ? 'ds-fail'
              : (HEALTH.some(function(h) { return h.status === 'warn'; }) || (ATTACH_CHECK.changed || []).length) ? 'ds-warn' : 'ds-ok';
    var dot = document.getElementById('ds-indicator');
    if (dot) dot.className = 'data-status-dot ' + worst;
  })();

  function openDataStatus() {
    var el = document.getElementById('ds-content');
    if (!el) return;
    // 資料來源：依種類分組，燈號＝綠（正常）／黃（最近失敗）／紅（超過天數沒成功）
    var ST = {ok: ['ds-ok', '正常'], warn: ['ds-warn', '最近失敗'], fail: ['ds-fail', '異常']};
    var row = function(status, name, mid, ts, tip, extra) {
      return '<div class="ds-row' + (extra ? ' ds-extra' : '') + '"' + (tip ? ' title="' + _escHtml(tip) + '"' : '') + '>' +
        ic('status-' + status, 'ds-ic ds-ic-' + status) + '<span class="ds-name">' + name + '</span>' +
        '<span class="ds-count">' + mid + '</span><span class="ds-ts">' + ts + '</span></div>';
    };
    // 各種類的補充列：法規快取筆數、附表是否換檔（換檔＝官方修正附表，試算資料要人工核對）
    var EXTRA = {
      law_xml: function() {
        if (!XML_CACHE_INFO || !XML_CACHE_INFO.exists) return row('warn', '法規 XML 快取', '尚無快取', '', '請執行 --fetch-xml', true);
        var age = XML_CACHE_INFO.age_days || 0;
        return row(age <= 7 ? 'ok' : 'warn', '法規 XML 快取（' + (XML_CACHE_INFO.count || 0) + ' 筆）',
                   age <= 1 ? '最新' : age + ' 天前', XML_CACHE_INFO.ts || '', '', true);
      },
      attachments: function() {
        if (!ATTACH_CHECK.checked) return row('warn', '附表版本比對', '尚未檢查', '', '由本機排程執行', true);
        var ch = ATTACH_CHECK.changed || [];
        if (ch.length) return row('fail', '附表已換檔，試算資料需人工核對：' + _escHtml(ch.map(function(c) { return c.law + c.table; }).join('、')),
                                  '已換檔', ATTACH_CHECK.checked, '', true);
        return row(ATTACH_CHECK.error ? 'warn' : 'ok', ATTACH_CHECK.error ? '部分附表檢查失敗' : '與官方附表版本一致',
                   ATTACH_CHECK.error ? '注意' : '一致', ATTACH_CHECK.checked, ATTACH_CHECK.error || '', true);
      }
    };
    var html = '';
    Object.keys(HEALTH_KINDS).forEach(function(kind) {
      var list = HEALTH.filter(function(h) { return h.kind === kind; });
      if (!list.length && !EXTRA[kind]) return;
      html += '<div class="ds-section-hd">' + HEALTH_KINDS[kind] + '</div>';
      list.forEach(function(h) {
        var tip = '最後嘗試 ' + (h.last_try || '—') + '；超過 ' + h.stale_days + ' 天沒成功會亮紅燈' + (h.error ? '；' + h.error : '');
        html += row(h.status, _escHtml(h.name), h.status === 'ok' ? (h.count ? h.count + ' 筆' : ST.ok[1]) : ST[h.status][1],
                    h.last_ok ? '成功 ' + h.last_ok.slice(5) : '從未成功', tip);
      });
      if (EXTRA[kind]) html += EXTRA[kind]();
    });
    if (!HEALTH.length) html += '<div class="ds-row">尚無監控資料（下次排程更新後出現）</div>';
    html += '<div class="ds-foot">' + ic('info') + ' 滑鼠移到各列可看最後嘗試時間與錯誤原因；每次重新產生網頁時更新。</div>';
    el.innerHTML = html;
    document.getElementById('ds-modal').classList.add('open');
  }
  function closeDataStatus() { document.getElementById('ds-modal').classList.remove('open'); }

  // ③ 合規風險矩陣（D3 泡泡圖）
  var _rmRendered = false;
  function renderRiskMatrix() {
    var el = document.getElementById("riskMatrix");
    // 計算每部法規風險評分
    function riskScore(r) {
      var s = 0;
      var fi = INSPECTION_FOCUS[r.name];
      if (fi) s += Math.max(0, 11 - fi.rank) * 8;  // 稽查排名 1→80, 10→8
      if (r.penalty_articles && r.penalty_articles.length) {
        var maxFine = 0;
        r.penalty_articles.forEach(function(pa) { if ((pa.fine_max||0) > maxFine) maxFine = pa.fine_max||0; });
        s += Math.min(50, maxFine * 2);
        var hasCriminal = r.penalty_articles.some(function(pa) { return pa.criminal; });
        if (hasCriminal) s += 20;
      }
      if (isRecent3m(r.date)) s += 15;
      else if (isRecent(r.date)) s += 8;
      return Math.min(100, Math.round(s));
    }
    // 準備資料點：只取有罰則或稽查重點的法規
    var pts = REGISTRY.filter(function(r) {
      return r.status !== '廢止' && (INSPECTION_FOCUS[r.name] || (r.penalty_articles && r.penalty_articles.length));
    }).map(function(r) {
      var fi = INSPECTION_FOCUS[r.name];
      var maxFine = 0;
      if (r.penalty_articles) r.penalty_articles.forEach(function(pa) { if ((pa.fine_max||0) > maxFine) maxFine = pa.fine_max||0; });
      var hasCriminal = r.penalty_articles && r.penalty_articles.some(function(pa) { return pa.criminal; });
      return {
        name: r.name, cat: r.cat || '其他',
        rank: fi ? fi.rank : 11,       // 11 = 非稽查重點
        fine: maxFine,
        artCount: r.articles ? r.articles.length : 0,
        criminal: hasCriminal,
        score: riskScore(r),
        recent: isRecent3m(r.date) ? 'recent3m' : isRecent(r.date) ? 'recent' : '',
        fi: fi
      };
    });

    if (!pts.length) { el.innerHTML = '<p style="padding:20px;color:var(--ink-soft)">無足夠資料建立風險矩陣</p>'; return; }

    var catPal = {'管理制度':'#dc4b4b','作業環境':'#e8813a','職業衛生':'#c99a1a','化學品安全':'#28a050','機械設備':'#2a72e0','特殊作業':'#7952c0','營造工程':'#b040a0','職業災害':'#3aa0d0','其他':'#888'};
    var W = el.clientWidth || 800;
    var isMobile = W < 500;
    var H = isMobile ? 320 : 520;
    var mg = isMobile ? {t:24, r:10, b:52, l:52} : {t:30, r:20, b:60, l:70};
    var iW = W - mg.l - mg.r, iH = H - mg.t - mg.b;

    el.innerHTML = '';
    var svg = d3.select(el).append("svg").attr("width", W).attr("height", H);
    var g = svg.append("g").attr("transform","translate(" + mg.l + "," + mg.t + ")");

    // 軸：X = 稽查排名（1最高→11非重點），Y = 最高罰鍰萬元
    var maxFineAll = d3.max(pts, function(d){ return d.fine; }) || 300;
    var xScale = d3.scaleLinear().domain([1, 12]).range([0, iW]);
    var yScale = d3.scaleLinear().domain([0, maxFineAll * 1.1]).range([iH, 0]);
    var rRange = isMobile ? [4, 18] : [6, 28];
    var rScale = d3.scaleSqrt().domain([0, d3.max(pts, function(d){ return d.artCount; }) || 1]).range(rRange);

    // 網格
    var yGrid = g.append("g").attr("class","rm-grid").call(
      d3.axisLeft(yScale).tickSize(-iW).ticks(isMobile ? 4 : 6)
        .tickFormat(function(d){ return d ? d + '萬' : '0'; })
    );
    yGrid.select(".domain").remove();
    yGrid.selectAll("text").style("font-size", isMobile ? "9px" : "10px");
    g.selectAll(".rm-grid line").style("stroke","var(--border)").style("stroke-dasharray","3,3").style("opacity",.6);

    // X 軸
    var xTicks = isMobile ? d3.range(1, 12, 2).concat([11]) : d3.range(1,12);
    var xAxis = d3.axisBottom(xScale).tickValues(xTicks).tickFormat(function(d){
      return d <= 10 ? '#' + d : (isMobile ? '其他' : '非重點');
    });
    g.append("g").attr("transform","translate(0," + iH + ")").call(xAxis)
      .selectAll("text").style("font-size", isMobile ? "9px" : "10px").attr("dy","1.2em");
    g.selectAll(".domain").style("stroke","var(--border)");
    g.selectAll(".tick line").style("stroke","var(--border)");

    // 軸標籤
    var axFsz = isMobile ? "9.5px" : "11px";
    var xLabelText = isMobile ? "← 稽查排名（1＝最高）" : "← 稽查排名（1＝最高頻率）　　　非稽查重點 →";
    g.append("text").attr("x", iW/2).attr("y", iH + (isMobile ? 42 : 48)).attr("text-anchor","middle")
      .style("font-size", axFsz).style("fill","var(--ink-soft)").text(xLabelText);
    var yAxisX = isMobile ? -42 : -52;
    g.append("text").attr("transform","rotate(-90)").attr("x",-iH/2).attr("y", yAxisX)
      .attr("text-anchor","middle").style("font-size", axFsz).style("fill","var(--ink-soft)").text("最高罰鍰（萬元）");

    // 刑事責任橫帶（視覺分區）
    var crimPts = pts.filter(function(d){ return d.criminal; });
    if (crimPts.length) {
      g.append("rect").attr("x",0).attr("y",0).attr("width",iW).attr("height",4)
        .style("fill","var(--danger-bg)");
      g.append("text").attr("x",iW-4).attr("y",14).attr("text-anchor","end")
        .style("font-size","9.5px").style("fill","var(--danger-bg)").text("含刑事責任");
    }

    // Jitter 避免重疊（同分類同位置）
    var jitterMap = {};
    pts.forEach(function(d) {
      var key = d.rank + '_' + d.fine;
      jitterMap[key] = (jitterMap[key] || 0) + 1;
      d._jitterIdx = jitterMap[key];
    });
    pts.forEach(function(d) {
      var key = d.rank + '_' + d.fine;
      var total = jitterMap[key];
      d._jx = (d._jitterIdx - (total + 1) / 2) * 18;
      d._jy = total > 1 ? (d._jitterIdx % 2 === 0 ? -12 : 12) : 0;
    });

    // 泡泡
    var tip = document.getElementById("rmTooltip");
    // 依提示框實際大小擺放：右側放不下改放游標左側，上下限制在視窗內（避免靠右的泡泡把提示擠成一條）
    function placeTip(x, y) {
      var gap = 14, w = tip.offsetWidth, h = tip.offsetHeight;
      var left = x + gap + w <= window.innerWidth - 8 ? x + gap : x - gap - w;
      var top = Math.min(Math.max(8, y - 10), window.innerHeight - h - 8);
      tip.style.left = Math.max(8, left) + 'px';
      tip.style.top = Math.max(8, top) + 'px';
    }
    var circles = g.selectAll(".rm-bubble").data(pts).enter().append("circle")
      .attr("class","rm-bubble")
      .attr("cx", function(d){ return xScale(d.rank + .5) + d._jx; })
      .attr("cy", function(d){ return yScale(d.fine) + d._jy; })
      .attr("r", function(d){ return rScale(d.artCount || 1); })
      .style("fill", function(d){ return catPal[d.cat] || catPal['其他']; })
      .style("fill-opacity", function(d){ return d.rank <= 10 ? .82 : .45; })
      .style("stroke", function(d){ return d.criminal ? "var(--danger)" : catPal[d.cat] || catPal['其他']; })
      .style("stroke-width", function(d){ return d.criminal ? 2.5 : 1; })
      .style("stroke-dasharray", function(d){ return d.criminal ? "4,2" : "none"; })
      .style("cursor","pointer")
      .on("mousemove", function(event, d) {
        var lines = ['<strong>' + d.name + '</strong>',
          '分類：' + d.cat,
          d.rank <= 10 ? '稽查排名：第 ' + d.rank + ' 名' : '（非稽查重點）',
          d.fine ? '最高罰鍰：' + d.fine + ' 萬元' : '罰鍰：未列明',
          d.criminal ? ic('criminal', 'tip-red') + ' 含刑事責任' : '',
          '條文數：' + d.artCount,
          '合規風險分數：' + d.score + ' / 100',
          d.recent === 'recent3m' ? ic('recent', 'tip-red') + ' 近3月修正' : d.recent === 'recent' ? ic('recent', 'tip-yellow') + ' 近期修正' : ''
        ].filter(Boolean).join('<br>');
        tip.innerHTML = lines;
        tip.style.display = 'block';
        placeTip(event.clientX, event.clientY);
      })
      .on("mouseleave", function() { tip.style.display = 'none'; })
      .on("click", function(event, d) {
        tip.style.display = 'none';
        var idx = REGISTRY.findIndex(function(r){ return r.name === d.name; });
        if (idx >= 0) openDrawer(REGISTRY[idx]);
      });

    // 標籤（只顯示稽查重點 top 5 + 高罰鍰；手機只顯示 top 3）
    var labelFilter = isMobile
      ? function(d){ return d.rank <= 3; }
      : function(d){ return d.rank <= 5 || d.fine >= 100; };
    g.selectAll(".rm-label").data(pts.filter(labelFilter))
      .enter().append("text").attr("class","rm-label")
      .attr("x", function(d){ return xScale(d.rank + .5) + d._jx; })
      .attr("y", function(d){ return yScale(d.fine) + d._jy - rScale(d.artCount || 1) - 3; })
      .attr("text-anchor","middle")
      .style("font-size", isMobile ? "8px" : "9px").style("fill","var(--ink)").style("pointer-events","none")
      .text(function(d) {
        var n = d.name.replace(/法|辦法|規則|標準|規定/g,'').replace(/（.+?）/g,'');
        return n.length > 8 ? n.slice(0,8)+'…' : n;
      });

    // 圖例（手機：2行，桌機：1行）
    var legCats = [...new Set(pts.map(function(d){ return d.cat; }))];
    if (!isMobile) {
      var legG = svg.append("g").attr("transform","translate(" + (mg.l + 8) + ",10)");
      legCats.forEach(function(cat, i) {
        legG.append("circle").attr("cx", i * 90).attr("cy",8).attr("r",5)
          .style("fill", catPal[cat] || catPal['其他']).style("fill-opacity",.8);
        legG.append("text").attr("x", i * 90 + 9).attr("y",12)
          .style("font-size","9.5px").style("fill","var(--ink-soft)").text(cat);
      });
      // 右上角泡泡大小說明
      var szG = svg.append("g").attr("transform","translate(" + (W - mg.r - 60) + ",10)");
      szG.append("text").attr("x",0).attr("y",9).style("font-size","9px").style("fill","var(--ink-soft)").text("○ 大小＝條文數");
    } else {
      // 手機：圖例用小點+分類名，兩列排列
      var legG = svg.append("g").attr("transform","translate(4," + (H - 18) + ")");
      legCats.slice(0, Math.min(5, legCats.length)).forEach(function(cat, i) {
        var col = i % 3, row = Math.floor(i / 3);
        var xOff = col * (W / 3), yOff = row * 14;
        legG.append("circle").attr("cx", xOff + 5).attr("cy", yOff + 4).attr("r",4)
          .style("fill", catPal[cat] || catPal['其他']);
        legG.append("text").attr("x", xOff + 12).attr("y", yOff + 8)
          .style("font-size","8.5px").style("fill","var(--ink-soft)").text(cat);
      });
    }

    // 分隔線：稽查重點 vs 非重點（手機省略標籤）
    g.append("line").attr("x1", xScale(11)).attr("x2", xScale(11)).attr("y1",0).attr("y2",iH)
      .style("stroke","var(--border)").style("stroke-dasharray","6,3");
    if (!isMobile) {
      g.append("text").attr("x", xScale(11) - 6).attr("y",10).attr("text-anchor","end")
        .style("font-size","9px").style("fill","var(--ink-soft)").text("稽查重點");
      g.append("text").attr("x", xScale(11) + 6).attr("y",10)
        .style("font-size","9px").style("fill","var(--ink-soft)").text("其他法規");
    }

    // 手機：tap tooltip（觸控設備）
    circles.on("touchstart", function(event, d) {
      event.preventDefault();
      var touch = event.touches[0];
      var lines = ['<strong>' + d.name + '</strong>',
        '分類：' + d.cat,
        d.rank <= 10 ? '稽查排名：第 ' + d.rank + ' 名' : '（非稽查重點）',
        d.fine ? '最高罰鍰：' + d.fine + ' 萬元' : '罰鍰：未列明',
        d.criminal ? ic('criminal', 'tip-red') + ' 含刑事責任' : '',
        '條文數：' + d.artCount,
        '合規風險分數：' + d.score + ' / 100'
      ].filter(Boolean).join('<br>');
      tip.innerHTML = lines + '<br><small style="color:var(--text-3)">點擊查看詳情</small>';
      tip.style.display = 'block';
      placeTip(touch.clientX, touch.clientY - 70);
      setTimeout(function(){ tip.style.display='none'; }, 3500);
    }, {passive:false});
  }

  // ② 修訂時間軸
  function _renderTimeline(rows) {
    var byYear = {};
    rows.forEach(function(r) {
      var yr = r.date ? r.date.slice(0, 4) : '待確認';
      if (!byYear[yr]) byYear[yr] = [];
      byYear[yr].push(r);
    });
    var years = Object.keys(byYear).sort(function(a, b) { return b.localeCompare(a); });
    var html = years.map(function(yr) {
      byYear[yr].sort(function(a, b) {
        if (!a.date && !b.date) return 0;
        if (!a.date) return 1;
        if (!b.date) return -1;
        return b.date.localeCompare(a.date);
      });
      var items = byYear[yr].map(function(r) {
        var tierCls = r.tier || 'dir';
        var ridx = REGISTRY.indexOf(r);
        var pen = r.penalty_articles && r.penalty_articles.length
          ? '<span class="art-chip-penalty" style="font-size:0.6875rem;padding:1px 4px">罰則×' + r.penalty_articles.length + '</span>' : '';
        return '<div class="tl-item" data-ridx="' + ridx + '" onclick="var _r=REGISTRY[+this.dataset.ridx];if(_r)openDrawer(_r);">'
          + '<div class="tl-item-date">' + (r.date || '待確認') + '</div>'
          + '<div class="tl-item-name">' + r.name + '</div>'
          + '<div class="tl-item-meta"><span class="tier-tag ' + tierCls + '" style="font-size:0.6875rem">' + TIER_LABEL[tierCls] + '</span>' + pen + '</div>'
          + '</div>';
      }).join('');
      return '<div class="tl-year-group">'
        + '<div class="tl-year-label">' + yr + '</div>'
        + '<div class="tl-items">' + items + '</div></div>';
    }).join('');
    document.getElementById("lawTimeline").innerHTML = html || '<div style="padding:20px;color:var(--ink-soft)">無符合條件的法規。</div>';
  }

  // ③ 罰則篩選切換
  function togglePenaltyFilter() {
    penaltyFilter = !penaltyFilter;
    document.getElementById("penaltyFilterBtn").classList.toggle("active", penaltyFilter);
    registryPage = 1; renderRegistry();
  }
  function toggleInspectFilter() {
    inspectFilter = !inspectFilter;
    document.getElementById("inspectFocusBtn").classList.toggle("active", inspectFilter);
    registryPage = 1; renderRegistry();
  }

  // ── 近期偵測天數（選項來自設定檔 osh_config.json）
  function initDetectDays() {
    var sel = document.getElementById('detectDays');
    sel.innerHTML = UI_CONFIG.detect_days_options.map(function(d) { return '<option value="' + d + '">' + d + '</option>'; }).join('');
    sel.value = String(detectDays);
    sel.onchange = function() { detectDays = +sel.value; registryPage = 1; renderRegistry(); };
  }

  // ── 介面選擇記憶：各分頁的搜尋、篩選、排序、檢視方式
  // 每次重繪就存（關閉頁面時再存一次）；載入還原期間不存，避免還原到一半就覆寫
  var UI_KEY = 'osh_ui';
  function saveUiPrefs() {
    if (_uiRestoring) return;
    var v = function(id) { var el = document.getElementById(id); return el ? el.value : ''; };
    var p = {
      tab: (document.querySelector('.tabpanel.active') || {}).id || '',
      lawSearch: v('lawSearch'), catFilter: catFilter, lawFilter: lawFilter, sortMode: sortMode, regViewMode: regViewMode,
      registryPage: registryPage, penaltyFilter: penaltyFilter, inspectFilter: inspectFilter, detectDays: detectDays,
      legendOpen: document.getElementById('legend-panel').classList.contains('open'),
      newsSearch: v('newsSearch'), newsFilter: newsFilter, srcTypes: Array.from(srcTypeFilter),
      hazardFilter: hazardFilter, caseLawFilter: caseLawFilter,
      chgMode: document.getElementById('chgPaneDrafts').style.display === 'none' ? 'changes' : 'drafts',
      chgDays: v('chgDays'), chgCat: v('chgCat'), chgSearch: v('chgSearch'), draftRange: v('draftRange'),
      scenarioSearch: v('scenarioSearch')
    };
    try { localStorage.setItem(UI_KEY, JSON.stringify(p)); } catch (e) {}
  }
  function _uiPrefs() { try { return JSON.parse(localStorage.getItem(UI_KEY) || 'null') || {}; } catch (e) { return {}; } }
  // 還原篩選狀態；已不存在的選項（例如設定檔拿掉的天數）就維持預設，不影響其他欄位
  function restoreUiPrefs() {
    var p = _uiPrefs();
    var setVal = function(id, val) {
      var el = document.getElementById(id);
      if (!el || val === undefined || val === null) return;
      if (el.tagName === 'SELECT' && !Array.from(el.options).some(function(o) { return o.value === String(val); })) return;
      el.value = val;
    };
    var has = function(sel) { return !!document.querySelector(sel); };
    setVal('lawSearch', p.lawSearch); setVal('newsSearch', p.newsSearch); setVal('chgSearch', p.chgSearch); setVal('scenarioSearch', p.scenarioSearch);
    setVal('chgDays', p.chgDays); setVal('chgCat', p.chgCat); setVal('draftRange', p.draftRange);
    if (p.catFilter && has('#catFilters [data-cat="' + p.catFilter + '"]')) catFilter = p.catFilter;
    if (p.lawFilter && has('[data-lawfilter="' + p.lawFilter + '"]')) lawFilter = p.lawFilter;
    if (p.sortMode && has('[data-sort="' + p.sortMode + '"]')) sortMode = p.sortMode;
    if (p.regViewMode && has('[data-regview="' + p.regViewMode + '"]')) regViewMode = p.regViewMode;
    if (UI_CONFIG.detect_days_options.indexOf(p.detectDays) >= 0) detectDays = p.detectDays;
    registryPage = +p.registryPage || 1;
    penaltyFilter = !!p.penaltyFilter; inspectFilter = !!p.inspectFilter;
    if (p.newsFilter && has('[data-filter="' + p.newsFilter + '"]')) newsFilter = p.newsFilter;
    if (Array.isArray(p.srcTypes)) {
      srcTypeFilter.clear();
      p.srcTypes.forEach(function(t) { if (has('[data-srctype="' + t + '"]')) srcTypeFilter.add(t); });
    }
    hazardFilter = p.hazardFilter || ''; caseLawFilter = p.caseLawFilter || '';
    // 按鈕狀態同步
    document.querySelectorAll('#catFilters .cat-btn').forEach(function(b) { b.classList.toggle('active', b.dataset.cat === catFilter); });
    document.querySelectorAll('[data-lawfilter]').forEach(function(b) { b.classList.toggle('active', b.dataset.lawfilter === lawFilter); });
    document.querySelectorAll('[data-sort]').forEach(function(b) { b.classList.toggle('active', b.dataset.sort === sortMode); });
    document.querySelectorAll('[data-regview]').forEach(function(b) { b.classList.toggle('active', b.dataset.regview === regViewMode); });
    document.querySelectorAll('[data-filter]').forEach(function(b) { b.classList.toggle('active', b.dataset.filter === newsFilter); });
    document.querySelectorAll('[data-srctype]').forEach(function(b) { b.classList.toggle('active', srcTypeFilter.has(b.dataset.srctype)); });
    document.getElementById('penaltyFilterBtn').classList.toggle('active', penaltyFilter);
    document.getElementById('inspectFocusBtn').classList.toggle('active', inspectFilter);
    document.getElementById('detectDays').value = String(detectDays);
    document.getElementById('legend-panel').classList.toggle('open', !!p.legendOpen);
    document.getElementById('legend-toggle-btn').classList.toggle('active', !!p.legendOpen);
    if (p.chgMode === 'drafts' && has('[data-chgmode="drafts"]')) document.querySelector('[data-chgmode="drafts"]').click();
  }

  // ── 直達網址：#law=<pcode 或法規名稱> 直接開啟該法規（通知信連結、分享用）
  function lawKey(r) { return r.pcode || r.name; }
  function lawFromHash() {
    var m = location.hash.match(/^#law=(.+)$/);
    if (!m) return null;
    var key = decodeURIComponent(m[1]);
    return REGISTRY.find(function(r) { return r.pcode === key || r.name === key; }) || null;
  }
  function openLawFromHash() { var r = lawFromHash(); if (r) { switchTab('registry'); openDrawer(r); } }
  window.addEventListener('hashchange', openLawFromHash);

  buildCatFilters();
  initDetectDays();
  restoreUiPrefs();
  initTheme();
  initFontSize();
  applyView();
  renderBoardArea();
  renderMuteList();
  showSkeleton();
  setTimeout(function() {
    renderNews();
    updateBadges();
    checkNewArticles();
    checkStarredUpdates();
  }, 300);
  renderRegistry();
  renderDirectives();
  renderScenarios();
  renderDutyForm();
  // 還原上次所在分頁；網址帶 #law= 時優先開啟該法規
  (function() { var tab = (_uiPrefs().tab || '').replace(/^tab-/, ''); if (tab && document.getElementById('tab-' + tab)) switchTab(tab); })();
  _uiRestoring = false;
  openLawFromHash();
  saveUiPrefs();
  window.addEventListener('beforeunload', saveUiPrefs);
