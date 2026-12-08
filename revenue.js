// ============ 營業額 ============
// 上面一張卡片：Eftpos、Cash、各外送 → 送出營業額
// 下面一張卡片：薪資一筆一筆記（員工、現金／轉帳／Super／Annual、金額），記在「發薪紀錄」
(() => {
const $ = id => document.getElementById(id);
const { addDays, todayStr, toMin, hrs, money, esc } = U;
const REV = ['eftpos', 'cash', 'panda', 'pandaPay', 'uber', 'doordash'];
let settings, bound = false, existRev = false, daySeq = 0, expSeq = 0, paySeq = 0;
let filled = null;   // 營業額的填寫日期和填寫人 { at, by }
let staff = [];      // 員工名單（排班頁的員工）
let hours = [];      // 這天這間店的排班時數 [{ name, min }]
let payItems = [];   // 這天這間店的發薪紀錄
let store = '';       // 目前在看哪間店（MC／QV）

const stores = () => (U.prefs.stores && U.prefs.stores.length ? U.prefs.stores : ['MC', 'QV']);

// 上方的店切換：MC 藍色、QV 黃色，整頁的主色跟著換
function renderStores() {
  if (!stores().includes(store)) store = stores()[0];
  $('revStore').innerHTML = stores().map(c => `<button type="button" data-store="${esc(c)}" class="${c === store ? 'on' : ''}">${esc(c)}</button>`).join('');
  $('rev').dataset.store = store;
  $('expStore').innerHTML = `<option value="">共用</option>` + stores().map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  $('expStore').value = store;
  Months.setStore(store);
}

function switchStore(c) {
  if (c === store) return;
  store = c;
  chrome.storage.local.set({ revStore: store });
  renderStores();
  setDate($('date').value || todayStr());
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
    ['payAmt', 'payNote'].forEach(id => $(id).addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); addPay(); }
    }));
    $('payAdd').onclick = addPay;
    $('payMethod').addEventListener('change', () => chrome.storage.local.set({ payMethod: $('payMethod').value }));
    $('payList').addEventListener('click', e => {
      const b = e.target.closest('button[data-id]');
      if (b) delPay(b.dataset.id, b);
    });
    // 點排班時數裡的名字＝選這個人
    $('payHours').addEventListener('click', e => {
      const b = e.target.closest('button[data-staff]');
      if (!b) return;
      $('payStaff').value = b.dataset.staff;
      $('payAmt').focus();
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
    ['expItem', 'expAmt'].forEach(id => $(id).addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); addExpense(); }
    }));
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
    chrome.storage.local.get(['expCat', 'payMethod']).then(v => {
      if (v.expCat) { lastCat = v.expCat; renderCats(); }
      if (v.payMethod) $('payMethod').value = v.payMethod;
    });
  }
  renderCats();
  Months.start(settings, setDate);
  setDate($('date').value || todayStr());
}

function shown() {
  if ($('date').value) { renderDate(); loadExpenses($('date').value); loadPay($('date').value); }
  setTimeout(() => $('eftpos').focus(), 0);
}

function refresh() {
  if ($('date').value) setDate($('date').value);
}

// ---------- 日期 ----------
function renderDate() {
  const d = $('date').value, t = todayStr();
  $('revDateText').textContent = U.fdw(d);
  $('revDateTag').textContent = d === t ? '今天' : d === addDays(t, -1) ? '昨天' : '';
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
  hours = null;
  renderHours();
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

  if (sched.status === 'fulfilled' && sched.value.ok) {
    calcHours(d, sched.value);
  } else {
    hours = [];
  }
  renderHours();
  renderStaffOpts();
}

// 有資料時顯示「填寫日期・填寫人」，沒資料時顯示這次會記成誰
function renderWho() {
  $('revWho').textContent = filled ? `填寫日期 ${filled.at}・填寫人 ${filled.by || '—'}` : `填寫人：${settings ? settings.name : ''}`;
}

function setDayState(state, err) {
  const el = $('revDayState');
  el.className = 'daystate ' + state;
  el.textContent = state === 'loading' ? '讀取這天的資料…' : state === 'unknown' ? '讀不到這天的資料' + (err ? '：' + err : '') : '';
  const rb = $('revSubmit');
  rb.textContent = existRev ? '更新營業額' : '送出營業額';
  rb.classList.toggle('update', existRev);
}

// ---------- 這天的排班時數（只看時數，不算錢）----------
function calcHours(d, r) {
  staff = (r.staff || []).map(p => p.name).filter(Boolean);
  // 只算這間店的班（舊的班沒有店，當成第一間店）
  const shifts = (r.shifts || []).filter(s => s.date === d && !s.off && (s.store || stores()[0]) === store);
  const per = new Map();
  shifts.forEach(s => per.set(s.name, (per.get(s.name) || 0) + toMin(s.end) - toMin(s.start)));
  hours = [...per].map(([name, min]) => ({ name, min }))
    .sort((a, b) => staff.indexOf(a.name) - staff.indexOf(b.name));
}

function renderHours() {
  const el = $('payHours');
  if (hours === null) { el.innerHTML = '<span class="muted">讀取這天的排班…</span>'; return; }
  if (!hours.length) { el.innerHTML = `<span class="muted">這天 ${esc(store)} 沒有排班</span>`; return; }
  const paid = new Set(payItems.map(x => x.staff));
  el.innerHTML = `<span class="muted">排班</span>` + hours.map(h =>
    `<button type="button" data-staff="${esc(h.name)}" class="${paid.has(h.name) ? 'paid' : ''}" title="選 ${esc(h.name)}">${esc(h.name)} <b>${hrs(h.min)}h</b></button>`).join('');
}

// 員工下拉：這天有排班的排前面，其他員工在後面
function renderStaffOpts() {
  const cur = $('payStaff').value;
  const on = (hours || []).map(h => h.name);
  const rest = staff.filter(n => !on.includes(n));
  const opt = n => `<option value="${esc(n)}">${esc(n)}</option>`;
  $('payStaff').innerHTML = `<option value="">選員工</option>` +
    (on.length ? `<optgroup label="這天有排班">${on.map(opt).join('')}</optgroup>` : '') +
    (rest.length ? `<optgroup label="${on.length ? '其他員工' : '員工'}">${rest.map(opt).join('')}</optgroup>` : '');
  if (cur && [...on, ...rest].includes(cur)) $('payStaff').value = cur;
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
  if (!vals.every(okNum)) return showMsg('revMsg', 'err', '金額請填 0 以上的數字（最多兩位小數）');
  if (vals.every(n => n === 0)) return showMsg('revMsg', 'err', '請至少填一個金額');
  const d = $('date').value;
  if (!d) return showMsg('revMsg', 'err', '請選擇營業日期');
  const btn = $('revSubmit');
  btn.disabled = true; btn.textContent = '送出中…';
  $('revMsg').hidden = true;
  try {
    const r = await Api.call({ action: 'add', part: 'rev', store, date: d, ...a, note: $('note').value.trim(), force: force || existRev }, settings);
    if (r.ok) {
      let html = `已${existRev ? '更新' : '寫入'} ${esc(store)} ${esc(U.fdw(d))} 的營業額，收入合計 ${money(r.income)}`;
      if (r.created) html += `<br>已自動新增「${esc(r.month)}」月份表`;
      showMsg('revMsg', 'ok', html);
      existRev = true;
      filled = { at: nowStamp(), by: settings.name };
      renderWho();
      Months.reload(d);
    } else if (r.duplicate) {
      const e = r.existing || {};
      showMsg('revMsg', 'warn', `${esc(store)} ${esc(U.fdw(d))} 已經有營業額：Eftpos ${show(e.eftpos)}、Cash ${show(e.cash)}、外送 ${show(e.delivery)}。要用這次的數字覆蓋嗎？` +
        `<div class="btns"><button type="button" class="primary" id="revYes">覆蓋</button><button type="button" class="ghost" id="revNo">取消</button></div>`);
      $('revYes').onclick = () => submitRev(true);
      $('revNo').onclick = () => ($('revMsg').hidden = true);
    } else {
      showMsg('revMsg', 'err', esc(r.error || '送出失敗'));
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
let cats = ['材料', '設備'], lastCat = '';

function renderCats() {
  const cur = cats.includes(lastCat) ? lastCat : cats[0];
  $('expCat').innerHTML = cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('') + `<option value="${NEW_CAT}">＋ 新增分類…</option>`;
  $('expCat').value = cur;
}

async function addCat() {
  const name = $('expCatName').value.trim();
  if (!name) { $('expCatName').focus(); return; }
  try {
    const r = await Api.call({ action: 'expense.addCat', cat: name }, settings);
    if (!r.ok) throw new Error(r.error || '新增分類失敗');
    cats = r.cats; lastCat = name;
    chrome.storage.local.set({ expCat: lastCat });
    $('expNewCat').hidden = true;
    renderCats();
    expMsg('ok', `已新增分類「${name}」`);
  } catch (e) {
    expMsg('err', e.message);
  }
}

const fmtAmt = n => '$' + Number(n || 0).toLocaleString('zh-TW', { maximumFractionDigits: 2 });

function renderExpenses(r) {
  const items = (r && r.items) || [];
  $('expTotal').textContent = fmtAmt(r ? r.total : 0);
  $('expList').innerHTML = items.length
    ? items.map(x => `<li><span class="n"><i class="st" data-st="${esc(x.store || '')}">${esc(x.store || '共用')}</i>${x.cat ? `<i class="cat">${esc(x.cat)}</i>` : ''}${esc(x.item)}</span><span class="p">${esc(x.pay)}</span>` +
        `<span class="a">${fmtAmt(x.amount)}</span><button type="button" class="del" data-id="${esc(x.id)}" title="刪除這筆" aria-label="刪除 ${esc(x.item)}">×</button></li>`).join('')
    : `<li class="empty">${r ? '這天還沒有支出' : '讀取中…'}</li>`;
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
    if (!r.ok) throw new Error(r.error || '讀取失敗');
    if (r.cats && r.cats.length && $('expNewCat').hidden) { cats = r.cats; renderCats(); }
    renderExpenses(r);
  } catch (e) {
    if (seq !== expSeq) return;
    $('expList').innerHTML = '<li class="empty">讀不到支出資料</li>';
    expMsg('err', e.message);
  }
}

async function addExpense() {
  const item = $('expItem').value.trim(), amount = Number($('expAmt').value);
  if (!item) { expMsg('err', '請填寫項目'); $('expItem').focus(); return; }
  if (!(amount > 0)) { expMsg('err', '請填寫金額'); $('expAmt').focus(); return; }
  const cat = $('expCat').value === NEW_CAT ? '' : $('expCat').value;
  const d = $('date').value, btn = $('expAdd');
  btn.disabled = true; btn.textContent = '存檔中…';
  try {
    const r = await Api.call({ action: 'expense.add', date: d, item, amount, pay: $('expPay').value, cat, store: $('expStore').value }, settings);
    if (!r.ok) throw new Error(r.error || '新增失敗');
    if (d === $('date').value) renderExpenses(r);
    $('expItem').value = ''; $('expAmt').value = '';
    expMsg('ok', `已新增：${item} ${fmtAmt(amount)}`);
    $('expItem').focus();
  } catch (e) {
    expMsg('err', e.message);
  } finally {
    btn.disabled = false; btn.textContent = '新增';
  }
}

// 刪除要按兩次：第一次變成「確定刪除？」
async function delExpense(id, btn) {
  if (!btn.classList.contains('confirm')) {
    $('expList').querySelectorAll('.del.confirm').forEach(b => { b.classList.remove('confirm'); b.textContent = '×'; });
    btn.classList.add('confirm'); btn.textContent = '確定刪除？';
    return;
  }
  btn.disabled = true;
  try {
    const r = await Api.call({ action: 'expense.delete', id }, settings);
    if (!r.ok) throw new Error(r.error || '刪除失敗');
    loadExpenses($('date').value);
    expMsg('ok', '已刪除');
  } catch (e) {
    btn.disabled = false;
    expMsg('err', e.message);
  }
}

// ---------- 薪資（發薪紀錄）----------
const PAY_ORDER = ['現金', '轉帳', 'Super', 'Annual'];

function renderPay(r) {
  payItems = (r && r.items) || [];
  const t = (r && r.totals) || {};
  $('payTotal').textContent = fmtAmt(t.total || 0);
  $('payList').innerHTML = payItems.length
    ? payItems.map(x => `<li><span class="n">${esc(x.staff)}${x.note ? `<small>${esc(x.note)}</small>` : ''}</span><span class="p pm" data-m="${esc(x.method)}">${esc(x.method)}</span>` +
        `<span class="a">${fmtAmt(x.amount)}</span><button type="button" class="del" data-id="${esc(x.id)}" title="刪除這筆" aria-label="刪除 ${esc(x.staff)} 這筆">×</button></li>`).join('')
    : `<li class="empty">${r ? '這天還沒有記薪資' : '讀取中…'}</li>`;
  const parts = PAY_ORDER.filter(m => t[m]).map(m => `${m} <b>${fmtAmt(t[m])}</b>`);
  $('paySum').innerHTML = parts.join('<i>・</i>');
  $('paySum').hidden = parts.length < 2;
  if (hours) renderHours();
}

function payMsg(type, text) {
  const m = $('payMsg');
  if (!text) { m.hidden = true; return; }
  m.className = 'msg ' + type; m.textContent = text; m.hidden = false;
}

async function loadPay(d) {
  const seq = ++paySeq;
  renderPay(null);
  payMsg();
  try {
    const r = await Api.call({ action: 'pay.list', date: d, store }, settings);
    if (seq !== paySeq) return;
    if (!r.ok) throw new Error(r.error || '讀取失敗');
    renderPay(r);
  } catch (e) {
    if (seq !== paySeq) return;
    $('payList').innerHTML = '<li class="empty">讀不到薪資資料</li>';
    payMsg('err', e.message);
  }
}

async function addPay() {
  const who = $('payStaff').value, amount = Number($('payAmt').value);
  if (!who) { payMsg('err', '請選員工'); $('payStaff').focus(); return; }
  if (!(amount > 0)) { payMsg('err', '請填寫金額'); $('payAmt').focus(); return; }
  const d = $('date').value, st = store, method = $('payMethod').value, btn = $('payAdd');
  btn.disabled = true; btn.textContent = '存檔中…';
  try {
    const r = await Api.call({ action: 'pay.add', date: d, store: st, staff: who, method, amount, note: $('payNote').value.trim() }, settings);
    if (!r.ok) throw new Error(r.error || '新增失敗');
    if (d === $('date').value && st === store) renderPay(r);
    $('payAmt').value = ''; $('payNote').value = '';
    payMsg('ok', `已新增：${who} ${method} ${fmtAmt(amount)}`);
    if (method === '現金') Months.reload(d);
    $('payStaff').focus();
  } catch (e) {
    payMsg('err', e.message);
  } finally {
    btn.disabled = false; btn.textContent = '新增';
  }
}

// 刪除要按兩次：第一次變成「確定刪除？」
async function delPay(id, btn) {
  if (!btn.classList.contains('confirm')) {
    $('payList').querySelectorAll('.del.confirm').forEach(b => { b.classList.remove('confirm'); b.textContent = '×'; });
    btn.classList.add('confirm'); btn.textContent = '確定刪除？';
    return;
  }
  btn.disabled = true;
  try {
    const r = await Api.call({ action: 'pay.delete', id }, settings);
    if (!r.ok) throw new Error(r.error || '刪除失敗');
    renderPay(r);
    payMsg('ok', '已刪除');
    Months.reload($('date').value);
  } catch (e) {
    btn.disabled = false;
    payMsg('err', e.message);
  }
}

window.Rev = { start, shown, refresh };
})();
