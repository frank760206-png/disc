// ============ 營業額 ============
// 上面一張卡片：Eftpos、Cash、各外送 → 送出營業額
// 下面一張卡片：薪資，選一個人、填 Cash／Transfer／Super／Annual，新增後列在下面（記在「發薪紀錄」）；選到已經記過的人就是更新
(() => {
const $ = id => document.getElementById(id);
const { addDays, todayStr, toMin, hrs, money, esc } = U;
const REV = ['eftpos', 'cash', 'panda', 'pandaPay', 'uber', 'doordash'];
let settings, bound = false, existRev = false, daySeq = 0, expSeq = 0, paySeq = 0;
let filled = null;   // 營業額的填寫日期和填寫人 { at, by }
let staff = [];      // 員工名單（排班頁設定的員工）
let staffHist = new Map();   // 最近發過薪的人：名字 → 最後一次（日期、各方式金額），新的在前
let pSug = [], pSugIdx = -1;
const PAY_IN = [['payCash', 'Cash'], ['payTr', 'Transfer'], ['paySuper', 'Super'], ['payAnnual', 'Annual']];
let payGroups = new Map(); // 這天這間店，每個人已經記的薪資
let store = '';       // 目前在看哪間店（MC／QV）

const stores = () => (U.prefs.stores && U.prefs.stores.length ? U.prefs.stores : ['MC', 'QV']);

// 上方的店切換：MC 藍色、QV 黃色，整頁的主色跟著換
function renderStores() {
  if (!stores().includes(store)) store = stores()[0];
  $('revStore').innerHTML = stores().map(c => `<button type="button" data-store="${esc(c)}" class="${c === store ? 'on' : ''}">${esc(c)}</button>`).join('');
  $('rev').dataset.store = store;
  $('expStore').innerHTML = `<option value="">Shared</option>` + stores().map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  $('expStore').value = store;
  Months.setStore(store);
}

function switchStore(c) {
  if (c === store) return;
  store = c;
  chrome.storage.local.set({ revStore: store });
  renderStores();
  setDate($('date').value || todayStr());
  loadStaffHist();
}

async function start(s) {
  settings = s;
  renderWho();
  if (!store) { const v = await chrome.storage.local.get(['revStore']); store = v.revStore || ''; }
  renderStores();
  if (!bound) {
    bound = true;
    $('revStore').addEventListener('click', e => { const b = e.target.closest('button[data-store]'); if (b) switchStore(b.dataset.store); });
    REV.forEach(id => $(id).addEventListener('input', updateTotal));
    // 薪資：按 Enter 新增
    PAY_IN.map(x => x[0]).concat('payNote').forEach(id => $(id).addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); addPay(); }
    }));
    $('payAdd').onclick = addPay;
    $('payList').addEventListener('click', e => {
      const b = e.target.closest('button[data-id]');
      if (b) delPay(b.dataset.id, b);
    });
    bindStaffSuggest();
    // 點列表裡的人＝叫出來改
    $('payList').addEventListener('click', e => {
      if (e.target.closest('button')) return;
      const li = e.target.closest('li[data-staff]');
      if (!li) return;
      $('payStaff').value = li.dataset.staff;
      hidePaySug();
      pickStaff();
      $('payCash').focus();
    });
    $('revForm').addEventListener('submit', e => { e.preventDefault(); submitRev(false); });
    $('revPrev').onclick = () => setDate(addDays($('date').value, -1));
    $('revNext').onclick = () => setDate(addDays($('date').value, 1));
    $('revToday').onclick = () => setDate(todayStr());
    // 日期：透明的日期欄蓋在按鈕上，手機點下去就是系統的日期選擇器
    $('date').addEventListener('change', () => { if ($('date').value) setDate($('date').value); });
    $('date').addEventListener('click', e => { try { e.target.showPicker(); } catch (err) { /* iPhone 會自己打開 */ } });
    // 材料支出：按 Enter 新增，不要送出整張表
    $('expAdd').onclick = addExpense;
    ['expPrice', 'expQty', 'expNote'].forEach(id => $(id).addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); addExpense(); }
    }));
    ['expPrice', 'expQty'].forEach(id => $(id).addEventListener('input', renderExpAmt));
    // 店家：最後一個選項是「＋ New…」，選了就打開輸入框
    $('expShop').addEventListener('change', () => {
      if ($('expShop').value === NEW_CAT) { $('expNewShop').hidden = false; $('expShopName').value = ''; $('expShopName').focus(); return; }
      lastShop = $('expShop').value;
      chrome.storage.local.set({ expShop: lastShop });
    });
    $('expShopSave').onclick = addShop;
    $('expShopName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addShop(); } });
    $('expShopCancel').onclick = () => { $('expNewShop').hidden = true; renderShops(); };
    bindSuggest();
    $('expList').addEventListener('click', e => {
      const b = e.target.closest('button[data-id]');
      if (b) delExpense(b.dataset.id, b);
    });
    // 分類：最後一個選項是「＋ 新增分類…」，選了就打開輸入框
    $('expCat').addEventListener('change', () => {
      if ($('expCat').value === NEW_CAT) { $('expNewCat').hidden = false; $('expCatName').value = ''; $('expCatName').focus(); return; }
      lastCat = $('expCat').value;
      chrome.storage.local.set({ expCat: lastCat });
    });
    $('expCatSave').onclick = addCat;
    $('expCatCancel').onclick = () => { $('expNewCat').hidden = true; renderCats(); };
    $('expCatName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addCat(); } });
    chrome.storage.local.get(['expCat', 'expShop']).then(v => {
      if (v.expCat) { lastCat = v.expCat; renderCats(); }
      if (v.expShop !== undefined) { lastShop = v.expShop; renderShops(); }
    });
    loadItems();
  }
  loadStaffHist();
  renderCats();
  Months.start(settings, setDate);
  setDate($('date').value || todayStr());
}

function shown() {
  if ($('date').value) { renderDate(); loadExpenses($('date').value); loadPay($('date').value); }
  setTimeout(() => $('eftpos').focus(), 0);
}

// 重新讀取這天的營業額、薪資、支出，還有品項清單（下拉重新整理會用到）
function refresh() {
  if ($('date').value) setDate($('date').value);
  loadItems();
  loadStaffHist();
}

// ---------- 日期 ----------
function renderDate() {
  const d = $('date').value, t = todayStr();
  $('revDateText').textContent = U.fdw(d);
  $('revDateTag').textContent = d === t ? 'Today' : d === addDays(t, -1) ? 'Yesterday' : '';
  $('revDateTag').hidden = !$('revDateTag').textContent;
  $('revNext').disabled = d >= t;
  $('revToday').hidden = d === t;
  $('date').max = t;
}

const blank = v => (v === '' || v == null ? '' : v);

async function setDate(d) {
  if (!d) return;
  if (d > todayStr()) d = todayStr();
  $('date').value = d;
  renderDate();
  Months.select(d);
  $('revMsg').hidden = true;
  REV.concat('note').forEach(id => ($(id).value = ''));
  existRev = false;
  filled = null;
  renderWho();
  setDayState('loading');
  updateTotal();
  loadExpenses(d);
  loadPay(d);

  const seq = ++daySeq;
  const [day, sched] = await Promise.allSettled([
    Api.call({ action: 'get', date: d, store }, settings),
    Api.call({ action: 'schedule.get', weekStart: d }, settings)
  ]);
  if (seq !== daySeq) return;

  if (day.status === 'fulfilled' && day.value.ok) {
    const r = day.value;
    existRev = r.existsRev != null ? !!r.existsRev : !!r.exists;
    if (existRev) {
      REV.forEach(k => ($(k).value = blank(k === 'eftpos' && r.eftpos === undefined ? r.card : r[k])));
      $('note').value = blank(r.note);
    }
    filled = existRev && r.filledAt ? { at: r.filledAt, by: r.filledBy || '' } : null;
    renderWho();
    setDayState('ok');
  } else {
    setDayState('unknown', day.status === 'fulfilled' ? day.value.error : day.reason && day.reason.message);
  }
  updateTotal();

  // 只拿員工名單，不跟排班比對
  if (sched.status === 'fulfilled' && sched.value.ok) {
    staff = (sched.value.staff || []).map(p => p.name).filter(Boolean);
  }
}

// 有資料時顯示「填寫日期・填寫人」，沒資料時顯示這次會記成誰
function renderWho() {
  $('revWho').textContent = filled ? `${filled.at} · ${filled.by || '—'}` : `By ${settings ? settings.name : ''}`;
}

function setDayState(state, err) {
  const el = $('revDayState');
  el.className = 'daystate ' + state;
  el.textContent = state === 'loading' ? 'Loading…' : state === 'unknown' ? 'Could not load this day' + (err ? ': ' + err : '') : '';
  const rb = $('revSubmit');
  rb.textContent = existRev ? 'Update' : 'Submit';
  rb.classList.toggle('update', existRev);
}

// ---------- 薪資：名字自己打，從最近發過薪的人裡找 ----------
// 讀最近半年的發薪紀錄：每個人最後一次在這間店的金額（沒在這間店發過就用其他店的）
async function loadStaffHist() {
  try {
    const to = todayStr(), from = addDays(to, -183);
    const r = await Api.call({ action: 'pay.range', from, to }, settings);
    if (!r.ok) return;
    const m = new Map();
    (r.items || []).slice().reverse().forEach(x => {
      let h = m.get(x.staff);
      if (!h) m.set(x.staff, (h = {}));
      const k = x.store === store ? 'here' : 'other';
      if (!h[k]) h[k] = { date: x.date, store: x.store, by: {} };
      if (h[k].date === x.date && h[k].store === x.store) h[k].by[x.method] = (h[k].by[x.method] || 0) + x.amount;
    });
    staffHist = new Map([...m].map(([n, h]) => [n, h.here || h.other]).sort((a, b) => (a[1].date < b[1].date ? 1 : -1)));
  } catch (e) { /* 讀不到就只是沒有建議 */ }
}

function staffNames() {
  const out = [...staffHist.keys()];
  staff.forEach(n => { if (!staffHist.has(n)) out.push(n); });
  return out;
}

function matchStaff(q) {
  q = q.trim().toLowerCase();
  const names = staffNames();
  if (!q) return names.slice(0, 8);
  return names
    .map(n => { const l = n.toLowerCase(); return l.includes(q) ? { n, s: l.startsWith(q) ? 0 : 1 } : null; })
    .filter(Boolean).sort((a, b) => a.s - b.s).slice(0, 8).map(x => x.n);
}

const lastLine = h => h ? U.PAY_METHODS.filter(m => h.by[m]).map(m => `${m === 'Transfer' ? 'Tr' : m} ${fmtAmt(h.by[m])}`).join(' · ') + ` · ${Number(h.date.slice(5, 7))}/${Number(h.date.slice(8))}` : '';

function renderPaySug() {
  const box = $('paySug');
  if (!pSug.length) { hidePaySug(); return; }
  box.innerHTML = pSug.map((n, i) => `<li role="option" data-i="${i}" class="${i === pSugIdx ? 'on' : ''}" aria-selected="${i === pSugIdx}"><span class="sn">${esc(n)}</span><span class="sc">${esc(lastLine(staffHist.get(n)))}</span></li>`).join('');
  box.hidden = false;
  $('payStaff').setAttribute('aria-expanded', 'true');
}
function hidePaySug() {
  $('paySug').hidden = true;
  $('payStaff').setAttribute('aria-expanded', 'false');
  pSug = []; pSugIdx = -1;
}

// 選了名字：這天已經記過就叫出來改；沒有的話帶入他上次的金額
function pickPaySug(n) {
  $('payStaff').value = n;
  hidePaySug();
  if (payGroups.has(n)) pickStaff();
  else {
    pickStaff(true);
    const h = staffHist.get(n);
    PAY_IN.forEach(([id, m]) => ($(id).value = h && h.by[m] ? h.by[m] : ''));
  }
  $('payCash').focus();
  try { $('payCash').select(); } catch (e) {}
}

function bindStaffSuggest() {
  const inp = $('payStaff');
  const show = () => { pSug = matchStaff(inp.value); pSugIdx = pSug.length && inp.value.trim() ? 0 : -1; renderPaySug(); };
  inp.addEventListener('input', () => { show(); pickStaff(true); });
  inp.addEventListener('focus', show);
  inp.addEventListener('keydown', e => {
    if (!$('paySug').hidden && pSug.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); pSugIdx = (pSugIdx + 1) % pSug.length; renderPaySug(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); pSugIdx = (pSugIdx - 1 + pSug.length) % pSug.length; renderPaySug(); return; }
      if (e.key === 'Escape') { hidePaySug(); return; }
      if (e.key === 'Enter' && pSugIdx >= 0) { e.preventDefault(); pickPaySug(pSug[pSugIdx]); return; }
    }
    if (e.key === 'Enter') { e.preventDefault(); hidePaySug(); $('payCash').focus(); }
  });
  $('paySug').addEventListener('pointerdown', e => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    e.preventDefault();
    pickPaySug(pSug[Number(li.dataset.i)]);
  });
  inp.addEventListener('blur', () => setTimeout(hidePaySug, 150));
}

// ---------- 送出 ----------
function readVals(ids) {
  const out = {};
  ids.forEach(id => { const v = $(id).value.trim(); out[id] = v === '' ? 0 : Number(v); });
  return out;
}

function updateTotal() {
  const a = readVals(REV);
  const vals = REV.map(k => a[k]);
  const bad = vals.some(n => isNaN(n) || n < 0);
  $('total').textContent = bad ? '—' : money(Math.round(vals.reduce((s, n) => s + n, 0) * 100) / 100);
}

function showMsg(id, type, html) {
  const m = $(id);
  m.className = 'msg ' + type;
  m.innerHTML = html;
  m.hidden = false;
}

const okNum = n => !isNaN(n) && n >= 0 && Math.round(n * 100) === n * 100;
const show = v => (v === '' || v == null ? '-' : money(v));

async function submitRev(force) {
  const a = readVals(REV), vals = REV.map(k => a[k]);
  if (!vals.every(okNum)) return showMsg('revMsg', 'err', 'Enter amounts ≥ 0 (max 2 decimals)');
  if (vals.every(n => n === 0)) return showMsg('revMsg', 'err', 'Enter at least one amount');
  const d = $('date').value;
  if (!d) return showMsg('revMsg', 'err', 'Pick a date');
  const btn = $('revSubmit');
  btn.disabled = true; btn.textContent = 'Saving…';
  $('revMsg').hidden = true;
  try {
    const r = await Api.call({ action: 'add', part: 'rev', store, date: d, ...a, note: $('note').value.trim(), force: force || existRev }, settings);
    if (r.ok) {
      let html = `${existRev ? 'Updated' : 'Saved'} ${esc(store)} ${esc(U.fdw(d))}, total ${money(r.income)}`;
      if (r.created) html += `<br>Created month block ${esc(r.month)}`;
      showMsg('revMsg', 'ok', html);
      existRev = true;
      filled = { at: nowStamp(), by: settings.name };
      renderWho();
      Months.reload(d);
    } else if (r.duplicate) {
      const e = r.existing || {};
      showMsg('revMsg', 'warn', `${esc(store)} ${esc(U.fdw(d))} already has Eftpos ${show(e.eftpos)}, Cash ${show(e.cash)}, Delivery ${show(e.delivery)}. Overwrite?` +
        `<div class="btns"><button type="button" class="primary" id="revYes">Overwrite</button><button type="button" class="ghost" id="revNo">Cancel</button></div>`);
      $('revYes').onclick = () => submitRev(true);
      $('revNo').onclick = () => ($('revMsg').hidden = true);
    } else {
      showMsg('revMsg', 'err', esc(r.error || 'Submit failed'));
    }
  } catch (e) {
    showMsg('revMsg', 'err', esc(e.message));
  } finally {
    btn.disabled = false;
    setDayState('ok');
  }
}

function nowStamp() {
  const n = new Date(), p = U.pad;
  return `${n.getFullYear()}/${p(n.getMonth() + 1)}/${p(n.getDate())} ${p(n.getHours())}:${p(n.getMinutes())}`;
}

// ---------- 當日材料支出 ----------
const NEW_CAT = '__new__';
const PAY_EN = { '現金': 'Cash', '刷卡': 'Card', '轉帳': 'Transfer' }; // 試算表存中文，畫面顯示英文
let cats = ['Ingredients', 'Equipment'], lastCat = '';

function renderCats() {
  const cur = cats.includes(lastCat) ? lastCat : cats[0];
  $('expCat').innerHTML = cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('') + `<option value="${NEW_CAT}">＋ New…</option>`;
  $('expCat').value = cur;
}

async function addCat() {
  const name = $('expCatName').value.trim();
  if (!name) { $('expCatName').focus(); return; }
  try {
    const r = await Api.call({ action: 'expense.addCat', cat: name }, settings);
    if (!r.ok) throw new Error(r.error || 'Failed');
    cats = r.cats; lastCat = name;
    chrome.storage.local.set({ expCat: lastCat });
    $('expNewCat').hidden = true;
    renderCats();
    expMsg('ok', `Added category ${name}`);
  } catch (e) {
    expMsg('err', e.message);
  }
}

const fmtAmt = n => '$' + Number(n || 0).toLocaleString('en-AU', { maximumFractionDigits: 2 });
const fmt2 = n => '$' + Number(n || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); // 單價、支出金額固定兩位小數

function renderExpenses(r) {
  const items = (r && r.items) || [];
  $('expTotal').textContent = fmt2(r ? r.total : 0);
  // 像薪資那樣的小表格：品項（下面一行寫店、分類、店家、付款、備註）｜數量｜單價｜金額
  const has = v => v !== '' && v != null;
  $('expList').innerHTML = items.length
    ? `<li class="ehead"><span>Item</span><span>Qty</span><span>Price</span><span>Amount</span><span></span></li>` +
      items.map(x => `<li class="erow"><span class="n">${esc(x.item)}${expSub(x)}</span>` +
        `<span class="v">${has(x.qty) ? esc(String(x.qty)) : ''}</span><span class="v">${has(x.price) ? fmt2(x.price) : ''}</span>` +
        `<span class="a">${fmt2(x.amount)}</span><button type="button" class="del" data-id="${esc(x.id)}" title="Delete" aria-label="Delete ${esc(x.item)}">×</button></li>`).join('')
    : `<li class="empty">${r ? 'No expense' : 'Loading…'}</li>`;
}

function expMsg(type, text) {
  const m = $('expMsg');
  if (!text) { m.hidden = true; return; }
  m.className = 'msg ' + type; m.textContent = text; m.hidden = false;
}

async function loadExpenses(d) {
  const seq = ++expSeq;
  renderExpenses(null);
  expMsg();
  try {
    const r = await Api.call({ action: 'expense.list', date: d }, settings);
    if (seq !== expSeq) return;
    if (!r.ok) throw new Error(r.error || 'Load failed');
    if (r.cats && r.cats.length && $('expNewCat').hidden) { cats = r.cats; renderCats(); }
    renderExpenses(r);
  } catch (e) {
    if (seq !== expSeq) return;
    $('expList').innerHTML = '<li class="empty">Could not load</li>';
    expMsg('err', e.message);
  }
}

async function addExpense() {
  hideSug();
  const item = $('expItem').value.trim();
  const price = $('expPrice').value === '' ? NaN : Number($('expPrice').value), qty = Number($('expQty').value);
  if (!item) { expMsg('err', 'Enter an item'); $('expItem').focus(); return; }
  if (!(price >= 0)) { expMsg('err', 'Enter a price'); $('expPrice').focus(); return; }
  if (!(qty > 0)) { expMsg('err', 'Quantity must be more than 0'); $('expQty').focus(); return; }
  const amount = Math.round(price * qty * 100) / 100;
  if (!(amount > 0)) { expMsg('err', 'Amount must be more than 0'); $('expPrice').focus(); return; }
  const cat = $('expCat').value === NEW_CAT ? '' : $('expCat').value;
  const d = $('date').value, btn = $('expAdd');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const shop = $('expShop').value === NEW_CAT ? '' : $('expShop').value;
    const r = await Api.call({ action: 'expense.add', date: d, item, price, qty, amount, pay: $('expPay').value, cat, store: $('expStore').value, shop, note: $('expNote').value.trim() }, settings);
    if (!r.ok) throw new Error(r.error || 'Add failed');
    if (d === $('date').value) renderExpenses(r);
    // 記住這次的單價，下次同一品項就帶這個價錢
    const it = itemsList.find(x => x.name === item);
    if (it) {
      it.last = price;
      if (!it.cat || it.fromHistory) it.cat = cat; // 沒有固定大類的品項：記住這次的分類
    } else {
      // 自己打字新增的品項：之後打字也找得到，分類、單價都帶這次的
      itemsList.push({ name: item, cat, price: '', last: price, fromHistory: true });
    }
    $('expItem').value = ''; $('expPrice').value = ''; $('expQty').value = '1'; $('expNote').value = '';
    expMsg('ok', `Added ${item}${qty !== 1 ? ` ${qty} × ${fmt2(price)}` : ''} = ${fmt2(amount)}`);
    $('expItem').focus();
  } catch (e) {
    expMsg('err', e.message);
  } finally {
    btn.disabled = false;
    renderExpAmt();
  }
}

// 列表裡品項下面的小字：Coles · 2 × $3.10 · 備註
function expSub(x) {
  const parts = [x.store || 'Shared'];
  if (x.cat) parts.push(x.cat);
  if (x.shop) parts.push(x.shop);
  if (x.pay) parts.push(PAY_EN[x.pay] || x.pay);
  if (x.note) parts.push(x.note);
  return `<small><i class="st" data-st="${esc(x.store || '')}"></i>${esc(parts.join(' · '))}</small>`;
}

// 新增按鈕上直接顯示金額（單價 × 數量）
function renderExpAmt() {
  const p = Number($('expPrice').value), q = Number($('expQty').value);
  const amt = $('expPrice').value !== '' && p >= 0 && q > 0 ? Math.round(p * q * 100) / 100 : 0;
  $('expAdd').textContent = amt ? `Add · ${fmt2(amt)}` : 'Add';
}

// ---------- 品項建議：打字時列出「品項」分頁裡接近的品項 ----------
let itemsList = [], sugIdx = -1, sugList = [], shops = ['Coles', 'Woolworths'], lastShop = '';

function renderShops() {
  const cur = lastShop === '' || shops.includes(lastShop) ? lastShop : '';
  $('expShop').innerHTML = `<option value="">—</option>` + shops.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('') + `<option value="${NEW_CAT}">＋ New…</option>`;
  $('expShop').value = cur;
}

async function addShop() {
  const name = $('expShopName').value.trim();
  if (!name) { $('expShopName').focus(); return; }
  try {
    const r = await Api.call({ action: 'expense.addShop', shop: name }, settings);
    if (!r.ok) throw new Error(r.error || 'Failed');
    shops = r.shops;
    lastShop = shops.find(x => x.toLowerCase() === name.toLowerCase()) || name;
    chrome.storage.local.set({ expShop: lastShop });
    $('expNewShop').hidden = true;
    renderShops();
    expMsg('ok', `Added shop ${lastShop}`);
  } catch (e) {
    expMsg('err', e.message);
  }
}
const defPrice = it => (it.last !== undefined && it.last !== '' ? it.last : it.price);

async function loadItems() {
  try {
    const r = await Api.call({ action: 'item.list' }, settings);
    if (!r.ok) return;
    itemsList = r.items || [];
    if (r.shops && r.shops.length && $('expNewShop').hidden) { shops = r.shops; renderShops(); }
    // 品項的大類也放進分類選單
    if (r.cats && r.cats.length && $('expNewCat').hidden) { cats = r.cats; renderCats(); }
  } catch (e) { /* 讀不到品項就只是沒有建議 */ }
}

function matchItems(q) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/);
  return itemsList
    .map(it => {
      const n = it.name.toLowerCase();
      if (!words.every(w => n.includes(w))) return null;
      // 開頭符合的排前面，其次是某個字的開頭符合
      const score = n.startsWith(q) ? 0 : n.split(/\s+/).some(w => w.startsWith(words[0])) ? 1 : 2;
      return { it, score };
    })
    .filter(Boolean)
    .sort((a, b) => a.score - b.score)
    .slice(0, 8)
    .map(x => x.it);
}

function renderSug() {
  const box = $('expSug');
  if (!sugList.length) { hideSug(); return; }
  box.innerHTML = sugList.map((it, i) => {
    const p = defPrice(it);
    return `<li role="option" data-i="${i}" class="${i === sugIdx ? 'on' : ''}" aria-selected="${i === sugIdx}"><span class="sn">${esc(it.name)}</span>` +
      `${it.cat ? `<span class="sc">${esc(it.cat)}</span>` : ''}<span class="sp">${p !== '' && p != null ? fmt2(p) : ''}</span></li>`;
  }).join('');
  box.hidden = false;
  $('expItem').setAttribute('aria-expanded', 'true');
}

function hideSug() {
  $('expSug').hidden = true;
  $('expItem').setAttribute('aria-expanded', 'false');
  sugList = []; sugIdx = -1;
}

// 選了建議：帶入品項、大類、單價，數量 1，接著跳到單價
function pickSug(it) {
  $('expItem').value = it.name;
  if (it.cat) {
    if (!cats.includes(it.cat)) { cats = cats.concat([it.cat]); }
    lastCat = it.cat; renderCats();
  }
  const p = defPrice(it);
  $('expPrice').value = p !== '' && p != null ? p : '';
  $('expQty').value = '1';
  hideSug();
  renderExpAmt();
  const target = $('expPrice').value === '' ? $('expPrice') : $('expQty');
  target.focus();
  try { target.select(); } catch (e) {}
}

function bindSuggest() {
  const inp = $('expItem');
  inp.addEventListener('input', () => { sugList = matchItems(inp.value); sugIdx = sugList.length ? 0 : -1; renderSug(); });
  inp.addEventListener('focus', () => { if (inp.value) { sugList = matchItems(inp.value); sugIdx = sugList.length ? 0 : -1; renderSug(); } });
  inp.addEventListener('keydown', e => {
    if (!$('expSug').hidden && sugList.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); sugIdx = (sugIdx + 1) % sugList.length; renderSug(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); sugIdx = (sugIdx - 1 + sugList.length) % sugList.length; renderSug(); return; }
      if (e.key === 'Escape') { hideSug(); return; }
      if (e.key === 'Enter' && sugIdx >= 0) { e.preventDefault(); pickSug(sugList[sugIdx]); return; }
    }
    if (e.key === 'Enter') { e.preventDefault(); $('expPrice').focus(); }
  });
  // 用 pointerdown，才不會被輸入框失去焦點先關掉
  $('expSug').addEventListener('pointerdown', e => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    e.preventDefault();
    pickSug(sugList[Number(li.dataset.i)]);
  });
  inp.addEventListener('blur', () => setTimeout(hideSug, 150));
}

// 刪除要按兩次：第一次變成「確定刪除？」
async function delExpense(id, btn) {
  if (!btn.classList.contains('confirm')) {
    $('expList').querySelectorAll('.del.confirm').forEach(b => { b.classList.remove('confirm'); b.textContent = '×'; });
    btn.classList.add('confirm'); btn.textContent = 'Delete?';
    return;
  }
  btn.disabled = true;
  try {
    const r = await Api.call({ action: 'expense.delete', id }, settings);
    if (!r.ok) throw new Error(r.error || 'Delete failed');
    loadExpenses($('date').value);
    expMsg('ok', 'Deleted');
  } catch (e) {
    btn.disabled = false;
    expMsg('err', e.message);
  }
}

// ---------- 薪資（發薪紀錄）----------
function renderPay(r) {
  const payItems = (r && r.items) || [];
  const t = (r && r.totals) || {};
  $('payTotal').textContent = fmtAmt(t.total || 0);
  // 同一個人合成一行：名字　Cash $500 / Transfer $300　合計
  const groups = U.groupPay(payItems);
  payGroups = new Map(groups.map(g => [g.staff, g]));
  // 四種方式各一欄，數字對齊；上面一列是欄名
  const num = v => (v ? Number(v).toLocaleString('en-AU', { maximumFractionDigits: 2 }) : '');
  $('payList').innerHTML = groups.length
    ? `<li class="phead"><span>Staff</span>${U.PAY_METHODS.map(m => `<span>${m}</span>`).join('')}<span>Total</span><span></span></li>` +
      groups.map(g => `<li data-staff="${esc(g.staff)}" title="${esc(g.notes.join(' · ') || 'Tap to edit')}"><span class="nm">${esc(g.staff)}</span>` +
        U.PAY_METHODS.map(m => `<span class="v">${num(g.by[m])}</span>`).join('') +
        `<span class="a">${fmtAmt(g.total)}</span><button type="button" class="del" data-id="${esc(g.ids.join(','))}" title="Delete" aria-label="Delete ${esc(g.staff)}">×</button></li>`).join('')
    : `<li class="empty">${r ? 'No wage' : 'Loading…'}</li>`;
  const parts = U.PAY_METHODS.filter(m => t[m]).map(m => `${m} <b>${fmtAmt(t[m])}</b>`);
  $('paySum').innerHTML = parts.join('<i>/</i>');
  $('paySum').hidden = parts.length < 2;
  pickStaff(true);
}

// 選員工：這天已經記過的人，把數字帶進來，按鈕變成「更新」
function pickStaff(keepTyped) {
  const g = payGroups.get($('payStaff').value.trim());
  const btn = $('payAdd');
  btn.textContent = g ? 'Update' : 'Add';
  btn.classList.toggle('update', !!g);
  if (keepTyped && !g) return;
  PAY_IN.forEach(([id, m]) => ($(id).value = g && g.by[m] ? g.by[m] : ''));
  $('payNote').value = g ? g.notes.join(' · ') : '';
}

function payMsg(type, text) {
  const m = $('payMsg');
  if (!text) { m.hidden = true; return; }
  m.className = 'msg ' + type; m.textContent = text; m.hidden = false;
}

async function loadPay(d) {
  const seq = ++paySeq;
  $('payStaff').value = '';
  PAY_IN.forEach(([id]) => ($(id).value = ''));
  $('payNote').value = '';
  renderPay(null);
  payMsg();
  try {
    const r = await Api.call({ action: 'pay.list', date: d, store }, settings);
    if (seq !== paySeq) return;
    if (!r.ok) throw new Error(r.error || 'Load failed');
    renderPay(r);
  } catch (e) {
    if (seq !== paySeq) return;
    $('payList').innerHTML = '<li class="empty">Could not load</li>';
    payMsg('err', e.message);
  }
}

async function addPay() {
  const who = $('payStaff').value.trim().replace(/\s+/g, ' ');
  if (!who) { payMsg('err', 'Enter the staff name'); $('payStaff').focus(); return; }
  const amounts = {}, done = [];
  for (const [id, m] of PAY_IN) {
    const v = $(id).value.trim(), n = v === '' ? 0 : Number(v);
    if (!okNum(n)) { payMsg('err', 'Enter amounts ≥ 0 (max 2 decimals)'); $(id).focus(); return; }
    amounts[m] = n;
    if (n) done.push(`${m} ${fmtAmt(n)}`);
  }
  const old = payGroups.get(who);
  if (!done.length && !old) { payMsg('err', 'Enter at least one amount'); $('payCash').focus(); return; }
  const d = $('date').value, st = store, btn = $('payAdd');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const r = await Api.call({ action: 'pay.add', date: d, store: st, staff: who, amounts, note: $('payNote').value.trim(), replace: !!old }, settings);
    if (!r.ok) throw new Error(r.error || 'Save failed');
    $('payStaff').value = '';
    if (d === $('date').value && st === store) renderPay(r);
    PAY_IN.forEach(([id]) => ($(id).value = ''));
    $('payNote').value = '';
    payMsg('ok', old ? (done.length ? `Updated ${who}: ${done.join(' / ')}` : `Deleted ${who}`) : `Added ${who}: ${done.join(' / ')}`);
    if (amounts.Cash || (old && old.by.Cash)) Months.reload(d);
    loadStaffHist();
    $('payStaff').focus();
  } catch (e) {
    payMsg('err', e.message);
  } finally {
    btn.disabled = false;
    pickStaff(true);
  }
}

// 刪除要按兩次：第一次變成「確定刪除？」
async function delPay(id, btn) {
  if (!btn.classList.contains('confirm')) {
    $('payList').querySelectorAll('.del.confirm').forEach(b => { b.classList.remove('confirm'); b.textContent = '×'; });
    btn.classList.add('confirm'); btn.textContent = 'Delete?';
    return;
  }
  btn.disabled = true;
  try {
    const r = await Api.call({ action: 'pay.delete', ids: id.split(',') }, settings);
    if (!r.ok) throw new Error(r.error || 'Delete failed');
    renderPay(r);
    payMsg('ok', 'Deleted');
    Months.reload($('date').value);
  } catch (e) {
    btn.disabled = false;
    payMsg('err', e.message);
  }
}

// 從 Home 的長條圖點某一天：切到那間店、那一天
function goto(d, st) {
  if (st && stores().includes(st) && st !== store) { store = st; chrome.storage.local.set({ revStore: store }); renderStores(); }
  setDate(d);
}

window.Rev = { start, shown, refresh, goto };
})();
