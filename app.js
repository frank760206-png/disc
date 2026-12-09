// ============ 分頁切換、設定 ============
const App = (() => {
  const $ = id => document.getElementById(id);
  const TABS = ['home', 'rev', 'spend', 'wages', 'sched', 'rent', 'loan'];
  const TAB_NAMES = { home: 'Home', rev: 'Revenue', spend: 'Expense', wages: 'Wage', sched: 'Roster', rent: 'Rent', loan: 'Loan' };
  let settings = null, tab = 'home';
  let hiddenTabs = [], isAdmin = false; // 後台設定：哪些分頁隱藏（全部裝置共用）
  const visibleTabs = () => TABS.filter(k => !hiddenTabs.includes(k));

  async function init() {
    settings = await Api.getSettings();
    await U.loadPrefs();
    const pref = await chrome.storage.local.get(['tab', 'hiddenTabs']);
    tab = TABS.includes(pref.tab) ? pref.tab : 'home';
    hiddenTabs = Array.isArray(pref.hiddenTabs) ? pref.hiddenTabs : [];
    applyHidden();

    fillPrefOptions();
    document.querySelectorAll('.apptabs .seg button').forEach(b => (b.onclick = () => {
      // 排班頁左上角空間小，分頁收成下拉：先點目前這頁展開，再選要去的頁
      const seg = $('appSeg');
      if (seg.parentElement.id === 'poolTop' && !seg.classList.contains('open')) { seg.classList.add('open'); return; }
      seg.classList.remove('open');
      showTab(b.dataset.tab);
    }));
    document.addEventListener('pointerdown', e => { if (!e.target.closest('#appSeg')) $('appSeg').classList.remove('open'); });
    $('openSettings').onclick = () => openSettings(true);
    $('setSave').onclick = saveSettings;
    $('setCancel').onclick = () => showTab(tab);
    $('setName').addEventListener('keydown', e => { if (e.key === 'Enter') saveSettings(); });

    if (!settings.url || !settings.token || !settings.name) return openSettings(false);
    Rev.start(settings);
    showTab(tab);
    loadAppSettings();
  }

  // 從後台讀「隱藏哪些分頁」，先用上次記住的，讀到再更新
  async function loadAppSettings(s = settings) {
    try {
      const r = await Api.call({ action: 'app.get' }, s);
      if (!r.ok) return;
      isAdmin = !!r.admin;
      hiddenTabs = (r.hidden || []).filter(k => TABS.includes(k));
      chrome.storage.local.set({ hiddenTabs });
      applyHidden();
      if (!$('setup').hidden) renderTabChecks(); else if (hiddenTabs.includes(tab)) showTab(visibleTabs()[0] || 'rev');
    } catch (e) { /* 讀不到就維持上次的 */ }
  }

  function applyHidden() {
    if (visibleTabs().length === 0) hiddenTabs = [];
    document.querySelectorAll('.apptabs .seg button').forEach(b => (b.hidden = hiddenTabs.includes(b.dataset.tab)));
    if (hiddenTabs.includes(tab)) tab = visibleTabs()[0];
  }

  function renderTabChecks() {
    $('setTabs').innerHTML = TABS.map(k => `<label class="chk"><input type="checkbox" data-tab="${k}"${hiddenTabs.includes(k) ? ' checked' : ''}${isAdmin ? '' : ' disabled'}>${TAB_NAMES[k]}</label>`).join('');
    $('setTabsHint').textContent = isAdmin ? 'Checked tabs are hidden on all devices.' : 'Only the admin can change this.';
  }

  function fillPrefOptions() {
    $('setDateFmt').innerHTML = U.FORMATS.map(([k, ex]) => `<option value="${k}">${ex}</option>`).join('');
    $('setStartDay').innerHTML = [1, 2, 3, 4, 5, 6, 0].map(i => `<option value="${i}">${U.WD[i]}</option>`).join('');
  }

  function showTab(t) {
    tab = t;
    chrome.storage.local.set({ tab: t });
    $('setup').hidden = true;
    document.querySelectorAll('.apptabs .seg button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    TABS.forEach(k => ($(k).hidden = k !== t));
    placeTabs(t === 'sched');
    $('pop').hidden = true;
    if (t === 'home') Home.shown(settings);
    else if (t === 'rev') Rev.shown();
    else if (t === 'spend') Spend.shown(settings);
    else if (t === 'wages') Wages.shown(settings);
    else if (t === 'loan') Loan.shown(settings);
    else if (t === 'rent') Rent.shown(settings);
    else if (t === 'sched') Sched.start(settings);
  }

  // ---------- 下拉重新整理（手機）：在最上面往下拉、放開就重新讀這一頁 ----------
  // 排班頁有拖拉排班，容易誤觸，所以不用；排班頁可以用選單裡的 Reload
  function refreshTab() {
    if (tab === 'home') Home.shown(settings);
    else if (tab === 'rev') Rev.refresh();
    else if (tab === 'spend') Spend.shown(settings);
    else if (tab === 'wages') Wages.shown(settings);
    else if (tab === 'loan') Loan.shown(settings);
    else if (tab === 'rent') Rent.shown(settings);
  }
  function setupPullRefresh() {
    const ind = document.createElement('div');
    ind.className = 'ptr';
    ind.setAttribute('aria-hidden', 'true');
    document.body.appendChild(ind);
    const PULL = 70;
    let y0 = null, dy = 0, scroller = null;
    const scrollParent = el => {
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        const oy = getComputedStyle(n).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return n;
      }
      return document.scrollingElement || document.documentElement;
    };
    const reset = () => { y0 = null; dy = 0; ind.classList.remove('show', 'ready'); ind.style.transform = ''; };
    document.addEventListener('touchstart', e => {
      if (tab === 'sched' || !$('setup').hidden || !$('pop').hidden || e.touches.length !== 1) return;
      if (e.target.closest('.acsug')) return;
      scroller = scrollParent(e.target);
      if (scroller.scrollTop > 0) return;
      y0 = e.touches[0].clientY; dy = 0;
    }, { passive: true });
    document.addEventListener('touchmove', e => {
      if (y0 === null) return;
      dy = e.touches[0].clientY - y0;
      if (dy <= 0 || scroller.scrollTop > 0) { reset(); return; }
      e.preventDefault(); // 不要讓整頁跟著彈
      const d = Math.min(dy * 0.5, PULL + 20);
      ind.classList.add('show');
      ind.classList.toggle('ready', dy >= PULL);
      ind.textContent = dy >= PULL ? '↻ Release to refresh' : '↓ Pull to refresh';
      ind.style.transform = `translate(-50%, ${d}px)`;
    }, { passive: false });
    document.addEventListener('touchend', () => {
      if (y0 === null) return;
      const go = dy >= PULL;
      reset();
      if (!go) return;
      ind.textContent = 'Refreshing…';
      ind.classList.add('show', 'busy');
      ind.style.transform = 'translate(-50%, 40px)';
      refreshTab();
      setTimeout(() => { ind.classList.remove('show', 'busy'); ind.style.transform = ''; }, 900);
    });
    document.addEventListener('touchcancel', reset);
  }
  setupPullRefresh();

  // 排班頁：分頁切換放到員工列表上方、⚙ 放到行事曆工具列，騰出上方空間給行事曆
  // 每一頁都用上方同一排分頁切換（排班頁也一樣）
  function placeTabs() {
    $('appSeg').classList.remove('open');
    $('appTop').append($('appSeg'), $('openSettings'));
    $('appTop').hidden = false;
  }

  // 不管貼上的是完整網址、多了空白或換行、手機自動加的符號，或只有部署 ID，都整理成標準網址
  function normalizeUrl(raw) {
    const t = String(raw || '').replace(/[\s\u200B-\u200D\uFEFF]/g, '');
    const m = t.match(/\/macros\/(?:[^/]+\/)?s\/([A-Za-z0-9_-]{20,})\/exec/) || t.match(/^(AKfyc[A-Za-z0-9_-]{20,})$/);
    return m ? `https://script.google.com/macros/s/${m[1]}/exec` : '';
  }

  // 預設連到自己的試算表（網址不是祕密，資料靠密碼保護）
  const DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbxlEzS1wgC6NeG2M1kMqSSPNLTUqGETZUY3LEQOpskuzv3ajZgaPnuMdInb9hwzFq-tvw/exec';

  function openSettings(cancellable = true) {
    placeTabs(false);
    TABS.forEach(k => ($(k).hidden = true));
    $('pop').hidden = true;
    $('setup').hidden = false;
    document.querySelectorAll('.apptabs .seg button').forEach(b => b.classList.remove('on'));
    $('setUrl').value = settings.url || normalizeUrl(decodeURIComponent((location.hash.match(/[#&]u=([^&]+)/) || [])[1] || '')) || DEFAULT_URL;
    $('setToken').value = settings.token || '';
    $('setName').value = settings.name || '';
    $('setDateFmt').value = U.prefs.dateFmt;
    $('setStartDay').value = String(U.prefs.startDay);
    $('setTheme').value = U.prefs.theme || 'auto';
    $('setStores').value = U.prefs.stores.join(', ');
    $('setStoreShort').value = U.prefs.stores.map(c => U.storeLetter(c)).join(', ');
    $('setCancel').hidden = !cancellable;
    $('setMsg').hidden = true;
    renderTabChecks();
  }

  async function saveSettings() {
    const url = normalizeUrl($('setUrl').value);
    if (url) $('setUrl').value = url;
    const s = { url: url || $('setUrl').value.trim(), token: $('setToken').value.trim(), name: $('setName').value.trim() };
    const stores = [...new Set($('setStores').value.split(/[,，、\s]+/).map(x => x.trim()).filter(Boolean))];
    const shorts = $('setStoreShort').value.split(/[,，、\s]+/).map(x => x.trim()).filter(Boolean);
    const storeShort = {};
    stores.forEach((c, i) => { storeShort[c] = shorts[i] || c.charAt(0).toUpperCase(); });
    const p = { dateFmt: $('setDateFmt').value, startDay: Number($('setStartDay').value), stores, storeShort, theme: $('setTheme').value };
    const msg = (type, t) => { $('setMsg').className = 'msg ' + type; $('setMsg').textContent = t; $('setMsg').hidden = false; };
    if (!$('setUrl').value.trim()) return msg('err', 'Paste the sheet URL');
    if (!url) return msg('err', 'Invalid URL. Paste the Apps Script deployment URL (https://script.google.com/macros/s/…/exec) or the AKfycb… ID');
    if (!s.token) return msg('err', 'Enter the password');
    if (!s.name) return msg('err', 'Enter your name');
    if (!stores.length) return msg('err', 'Enter at least one store');
    const hide = [...$('setTabs').querySelectorAll('input:checked')].map(x => x.dataset.tab);
    if (isAdmin && hide.length >= TABS.length) return msg('err', 'Keep at least one tab');

    $('setSave').disabled = true;
    msg('ok', 'Connecting…');
    try {
      const r = await Api.call({ action: 'ping' }, s);
      if (!r.ok) throw new Error(r.error || 'Connection failed');
      const first = !settings.url;
      const connChanged = s.url !== settings.url || s.token !== settings.token || s.name !== settings.name;
      const prefsChanged = Object.keys(p).some(k => JSON.stringify(p[k]) !== JSON.stringify(U.prefs[k]));
      await chrome.storage.sync.set(s);
      await U.savePrefs(p);
      settings = s;
      if (isAdmin && JSON.stringify(hide) !== JSON.stringify(hiddenTabs)) {
        const h = await Api.call({ action: 'app.setHidden', hidden: hide }, s);
        if (!h.ok) throw new Error(h.error || 'Could not save tab settings');
        hiddenTabs = h.hidden;
        chrome.storage.local.set({ hiddenTabs });
        applyHidden();
      }
      if (first || connChanged) loadAppSettings(s);
      if (first || connChanged) {
        Rev.start(settings);
        Sched.updateSettings(settings);
      } else if (prefsChanged) {
        Rev.refresh();
      }
      if (prefsChanged) Sched.prefsChanged();
      showTab(first ? visibleTabs()[0] : hiddenTabs.includes(tab) ? visibleTabs()[0] : tab);
    } catch (e) {
      msg('err', e.message);
    } finally {
      $('setSave').disabled = false;
    }
  }

  document.addEventListener('DOMContentLoaded', init);
  return { openSettings, showTab };
})();
