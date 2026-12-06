// ============ 營業額 ============
// 上面一張卡片：Eftpos、Cash、各外送 → 送出營業額
// 下面一張卡片：現金薪資、轉帳薪資 → 送出薪資（和排班算出的金額比對）
(() => {
const $ = id => document.getElementById(id);
const { addDays, todayStr, toMin, hrs, money, esc } = U;
const REV = ['eftpos', 'cash', 'panda', 'pandaPay', 'uber', 'doordash'];
const WAGE = ['wage', 'wageTr', 'wageSuper', 'wageAnnual'];
let settings, bound = false, existRev = false, existWage = false, daySeq = 0, expSeq = 0;
let expected = null; // { cash, transfer, rows, missing } 或 { none: true }
let filled = null;   // 營業額的填寫日期和填寫人 { at, by }
let wageFilled = null;
let wageOpen = false; // 排班薪資明細要不要展開（記住上次的選擇）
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
    WAGE.forEach(id => {
      $(id).addEventListener('input', renderWageCheck);
      $(id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitWage(false); } });
    });
    $('revForm').addEventListener('submit', e => { e.preventDefault(); submitRev(false); });
    $('wageSubmit').onclick = () => submitWage(false);
    $('revPrev').onclick = () => setDate(addDays($('date').value, -1));
    $('revNext').onclick = () => setDate(addDays($('date').value, 1));
    $('revToday').onclick = () => setDate(todayStr());
    // 日期：透明的日期欄蓋在按鈕上，手機點下去就是系統的日期選擇器
    $('date').addEventListener('change', () => { if ($('date').value) setDate($('date').value); });
    $('date').addEventListener('click', e => { try { e.target.showPicker(); } catch (err) { /* iPhone 會自己打開 */ } });
    // 「帶入」排班算出的薪資（現金、轉帳一起）
    $('wageCheck').addEventListener('click', e => {
      if (e.target.id !== 'wageFill' || !expected || expected.none) return;
      $('wage').value = expected.cash || '';
      $('wageTr').value = expected.transfer || '';
      renderWageCheck();
    });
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
    chrome.storage.local.get(['expCat', 'wageOpen']).then(v => {
      if (v.expCat) { lastCat = v.expCat; renderCats(); }
      wageOpen = !!v.wageOpen;
      const det = $('wageCheck').querySelector('details');
      if (det) det.open = wageOpen;
    });
    // 收合／展開排班薪資明細
    $('wageCheck').addEventListener('toggle', e => {
      if (e.target.tagName !== 'DETAILS') return;
      wageOpen = e.target.open;
      chrome.storage.local.set({ wageOpen });
    }, true);
  }
  renderCats();
  Months.start(settings, setDate);
  setDate($('date').value || todayStr());
}

function shown() {
  if ($('date').value) { renderDate(); loadExpenses($('date').value); }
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
  $('wageMsg').hidden = true;
  REV.concat(WAGE, 'note').forEach(id => ($(id).value = ''));
  existRev = existWage = false;
  filled = wageFilled = null;
  renderWho();
  setDayState('loading');
  updateTotal();
  expected = null;
  renderWageCheck('loading');
  loadExpenses(d);

  const seq = ++daySeq;
  const [day, sched] = await Promise.allSettled([
    Api.call({ action: 'get', date: d, store }, settings),
    Api.call({ action: 'schedule.get', weekStart: d }, settings)
  ]);
  if (seq !== daySeq) return;

  if (day.status === 'fulfilled' && day.value.ok) {
    const r = day.value;
    existRev = r.existsRev != null ? !!r.existsRev : !!r.exists;
    existWage = !!r.existsWage;
    if (existRev) {
      REV.forEach(k => ($(k).value = blank(k === 'eftpos' && r.eftpos === undefined ? r.card : r[k])));
      $('note').value = blank(r.note);
    }
    if (existWage) {
      $('wage').value = blank(r.wageCash !== undefined ? r.wageCash : r.wage);
      $('wageTr').value = blank(r.wageTransfer);
      $('wageSuper').value = blank(r.wageSuper);
      $('wageAnnual').value = blank(r.wageAnnual);
    }
    filled = existRev && r.filledAt ? { at: r.filledAt, by: r.filledBy || '' } : null;
    wageFilled = existWage && r.wageAt ? { at: r.wageAt, by: r.wageBy || '' } : null;
    renderWho();
    setDayState('ok');
  } else {
    setDayState('unknown', day.status === 'fulfilled' ? day.value.error : day.reason && day.reason.message);
  }
  updateTotal();

  if (sched.status === 'fulfilled' && sched.value.ok) {
    expected = calcExpected(d, sched.value);
    renderWageCheck();
  } else {
    expected = null;
    renderWageCheck('error');
  }
}

// 有資料時顯示「填寫日期・填寫人」，沒資料時顯示這次會記成誰
function renderWho() {
  $('revWho').textContent = filled ? `填寫日期 ${filled.at}・填寫人 ${filled.by || '—'}` : `填寫人：${settings ? settings.name : ''}`;
  $('wageWho').textContent = wageFilled ? `填寫日期 ${wageFilled.at}・填寫人 ${wageFilled.by || '—'}` : `填寫人：${settings ? settings.name : ''}`;
}

function setDayState(state, err) {
  const el = $('revDayState');
  el.className = 'daystate ' + state;
  el.textContent = state === 'loading' ? '讀取這天的資料…' : state === 'unknown' ? '讀不到這天的資料' + (err ? '：' + err : '') : '';
  const rb = $('revSubmit'), wb = $('wageSubmit');
  rb.textContent = existRev ? '更新營業額' : '送出營業額';
  rb.classList.toggle('update', existRev);
  wb.textContent = existWage ? '更新薪資' : '送出薪資';
  wb.classList.toggle('update', existWage);
}

// ---------- 和排班比對薪資 ----------
function calcExpected(d, r) {
  const staff = new Map((r.staff || []).map(p => [p.name, p]));
  // 只算這間店的班（舊的班沒有店，當成第一間店）
  const shifts = (r.shifts || []).filter(s => s.date === d && (s.store || stores()[0]) === store);
  if (!shifts.length) return { none: true, store };
  const per = new Map();
  shifts.forEach(s => per.set(s.name, (per.get(s.name) || 0) + toMin(s.end) - toMin(s.start)));
  const out = { cash: 0, transfer: 0, rows: [], missing: [] };
  const num = v => (v === '' || v == null || isNaN(Number(v)) ? 0 : Number(v));
  per.forEach((min, name) => {
    const p = staff.get(name) || {};
    // 相容上一版的格式（一個時薪＋付款方式）
    let cashRate = num(p.rateCash), trRate = num(p.rateTransfer);
    if (p.rateCash === undefined && p.rate !== undefined) { if (p.pay === '轉帳') trRate = num(p.rate); else cashRate = num(p.rate); }
    if (!cashRate && !trRate) { out.missing.push(`${name} ${hrs(min)}h`); return; }
    if (cashRate) { const w = Math.round(min / 60 * cashRate); out.cash += w; out.rows.push({ name, h: hrs(min), rate: cashRate, method: '現金', w }); }
    if (trRate) { const w = Math.round(min / 60 * trRate); out.transfer += w; out.rows.push({ name, h: hrs(min), rate: trRate, method: '轉帳', w }); }
  });
  return out;
}

// 一個欄位跟排班比：相符／多／少／沒填
function cmp(v, exp) {
  if (v === '') return exp ? `<span class="muted">排班 $${money(exp)}</span>` : '';
  const n = Number(v);
  if (Math.abs(n - exp) < 0.005) return '<span class="ok">✓ 相符</span>';
  const diff = n - exp;
  return `<span class="warn">⚠ ${diff > 0 ? '多' : '少'} $${money(Math.abs(diff))}</span>`;
}

function renderWageCheck(state) {
  const box = $('wageCheck');
  box.hidden = false;
  box.className = 'wagecheck';
  if (state === 'loading') { box.classList.add('muted'); box.textContent = '讀取這天的排班…'; return; }
  if (state === 'error' || !expected) { box.classList.add('muted'); box.textContent = '讀不到排班資料，無法比對'; return; }
  if (expected.none) { box.classList.add('muted'); box.textContent = `這天 ${store} 沒有排班，無法比對薪資`; return; }

  const vc = $('wage').value.trim(), vt = $('wageTr').value.trim();
  const same = (v, e) => (v === '' ? !e : Math.abs(Number(v) - e) < 0.005);
  const allOk = same(vc, expected.cash) && same(vt, expected.transfer);
  const fill = allOk ? '' : `<button type="button" id="wageFill" class="fill">帶入金額</button>`;
  const line = `<div class="wcmp"><span>現金 ${cmp(vc, expected.cash)}</span><span>轉帳 ${cmp(vt, expected.transfer)}</span>${fill}</div>`;
  let table = '';
  if (expected.rows.length) {
    table = `<table class="wtable"><thead><tr><th>人名</th><th>時數</th><th>時薪</th><th>方式</th><th>總額</th></tr></thead><tbody>` +
      expected.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.h}</td><td>$${money(r.rate)}</td><td><span class="pm ${r.method === '轉帳' ? 'tr' : 'cs'}">${r.method}</span></td><td>$${money(r.w)}</td></tr>`).join('') +
      `</tbody><tfoot><tr><td colspan="4">現金合計</td><td>$${money(expected.cash)}</td></tr><tr><td colspan="4">轉帳合計</td><td>$${money(expected.transfer)}</td></tr></tfoot></table>`;
  }
  const miss = expected.missing.length ? `<span class="miss">沒填時薪，未計入：${esc(expected.missing.join('、'))}</span>` : '';
  if (allOk && (vc !== '' || vt !== '')) box.classList.add('ok');
  else if ((vc !== '' || vt !== '') && !allOk) box.classList.add('warn');
  box.innerHTML = line + (table
    ? `<details class="wdetail"${wageOpen ? ' open' : ''}><summary>排班薪資明細（現金 $${money(expected.cash)}・轉帳 $${money(expected.transfer)}）</summary><div class="detail">${table}${miss}</div></details>`
    : `<div class="detail">${miss}</div>`);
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

async function submitWage(force) {
  const a = readVals(WAGE);
  if (!WAGE.every(k => okNum(a[k]))) return showMsg('wageMsg', 'err', '薪資請填 0 以上的數字');
  if (WAGE.every(k => !a[k])) return showMsg('wageMsg', 'err', '請至少填一項薪資');
  const d = $('date').value;
  const btn = $('wageSubmit');
  btn.disabled = true; btn.textContent = '送出中…';
  $('wageMsg').hidden = true;
  try {
    const r = await Api.call({
      action: 'add', part: 'wage', store, date: d, wageCash: a.wage, wageTransfer: a.wageTr, wageSuper: a.wageSuper, wageAnnual: a.wageAnnual, force: force || existWage,
      expectedWage: expected && !expected.none ? expected.cash : ''
    }, settings);
    if (r.ok) {
      showMsg('wageMsg', 'ok', `已${existWage ? '更新' : '寫入'} ${esc(store)} ${esc(U.fdw(d))} 的薪資：` +
        [['現金', r.wageCash], ['轉帳', r.wageTransfer], ['Super', r.wageSuper], ['Annual', r.wageAnnual]].filter(x => x[1]).map(x => `${x[0]} ${money(x[1])}`).join('、'));
      existWage = true;
      wageFilled = { at: nowStamp(), by: settings.name };
      renderWho();
      Months.reload(d);
    } else if (r.duplicate) {
      const e = r.existing || {};
      showMsg('wageMsg', 'warn', `${esc(store)} ${esc(U.fdw(d))} 已經有薪資：現金 ${show(e.wageCash)}、轉帳 ${show(e.wageTransfer)}、Super ${show(e.wageSuper)}、Annual ${show(e.wageAnnual)}。要覆蓋嗎？` +
        `<div class="btns"><button type="button" class="primary" id="wageYes">覆蓋</button><button type="button" class="ghost" id="wageNo">取消</button></div>`);
      $('wageYes').onclick = () => submitWage(true);
      $('wageNo').onclick = () => ($('wageMsg').hidden = true);
    } else {
      showMsg('wageMsg', 'err', esc(r.error || '送出失敗'));
    }
  } catch (e) {
    showMsg('wageMsg', 'err', esc(e.message));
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

window.Rev = { start, shown, refresh };
})();
