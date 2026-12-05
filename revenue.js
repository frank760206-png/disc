// ============ 營業額 ============
(() => {
const $ = id => document.getElementById(id);
const { addDays, todayStr, toMin, hrs, money, esc } = U;
const INCOME = ['card', 'cash', 'panda'];
const FIELDS = ['card', 'cash', 'panda', 'wage'];
let settings, bound = false, existing = false, daySeq = 0, expSeq = 0;
let expected = null; // { total, rows, transfer, missing } 或 null（沒有排班）
let filled = null;   // 這天的填寫日期和填寫人 { at, by }

function start(s) {
  settings = s;
  renderWho();
  if (!bound) {
    bound = true;
    INCOME.forEach(id => $(id).addEventListener('input', updateTotal));
    $('wage').addEventListener('input', renderWageCheck);
    $('revForm').addEventListener('submit', e => { e.preventDefault(); submit(false); });
    $('revPrev').onclick = () => setDate(addDays($('date').value, -1));
    $('revNext').onclick = () => setDate(addDays($('date').value, 1));
    $('revToday').onclick = () => setDate(todayStr());
    // 日期：透明的日期欄蓋在按鈕上，手機點下去就是系統的日期選擇器
    $('date').addEventListener('change', () => { if ($('date').value) setDate($('date').value); });
    $('date').addEventListener('click', e => { try { e.target.showPicker(); } catch (err) { /* iPhone 會自己打開 */ } });
    // 「帶入」排班算出的現金薪資
    $('wageCheck').addEventListener('click', e => {
      if (e.target.id !== 'wageFill' || !expected || expected.none) return;
      $('wage').value = expected.total;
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
    chrome.storage.local.get(['expCat']).then(v => { if (v.expCat) { lastCat = v.expCat; renderCats(); } });
  }
  renderCats();
  Months.start(settings, setDate);
  setDate($('date').value || todayStr());
  loadRecent();
}

function shown() {
  if ($('date').value) { renderDate(); loadExpenses($('date').value); }
  setTimeout(() => $('card').focus(), 0);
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

async function setDate(d) {
  if (!d) return;
  if (d > todayStr()) d = todayStr();
  $('date').value = d;
  renderDate();
  Months.select(d);
  $('revMsg').hidden = true;
  FIELDS.concat('note').forEach(id => ($(id).value = ''));
  existing = false;
  filled = null;
  renderWho();
  setDayState('loading');
  updateTotal();
  expected = null;
  renderWageCheck('loading');
  loadExpenses(d);

  const seq = ++daySeq;
  const [day, sched] = await Promise.allSettled([
    Api.call({ action: 'get', date: d }, settings),
    Api.call({ action: 'schedule.get', weekStart: d }, settings)
  ]);
  if (seq !== daySeq) return;

  if (day.status === 'fulfilled' && day.value.ok) {
    const r = day.value;
    existing = !!r.exists;
    if (existing) FIELDS.forEach(k => ($(k).value = r[k] === '' || r[k] == null ? '' : r[k]));
    filled = existing && r.filledAt ? { at: r.filledAt, by: r.filledBy || '' } : null;
    renderWho();
    setDayState(existing ? 'existing' : 'new');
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
  const el = $('revWho');
  if (filled) el.textContent = `填寫日期 ${filled.at}・填寫人 ${filled.by || '—'}`;
  else el.textContent = `填寫人：${settings ? settings.name : ''}`;
}

function setDayState(state, err) {
  const el = $('revDayState');
  el.className = 'daystate ' + state;
  el.textContent = {
    loading: '讀取這天的資料…',
    existing: '',
    new: '這天還沒有資料',
    unknown: '讀不到這天的資料' + (err ? '：' + err : '')
  }[state];
  $('revSubmit').textContent = state === 'existing' ? '更新' : '送出';
  $('revSubmit').classList.toggle('update', state === 'existing');
}

// ---------- 和排班比對現金薪資 ----------
function calcExpected(d, r) {
  const staff = new Map((r.staff || []).map(p => [p.name, p]));
  const shifts = (r.shifts || []).filter(s => s.date === d);
  if (!shifts.length) return { none: true };
  const per = new Map();
  shifts.forEach(s => per.set(s.name, (per.get(s.name) || 0) + toMin(s.end) - toMin(s.start)));
  const out = { total: 0, rows: [], transfer: [], missing: [] };
  const num = v => (v === '' || v == null || isNaN(Number(v)) ? 0 : Number(v));
  per.forEach((min, name) => {
    const p = staff.get(name) || {};
    // 相容上一版的格式（一個時薪＋付款方式）
    let cashRate = num(p.rateCash), trRate = num(p.rateTransfer);
    if (p.rateCash === undefined && p.rate !== undefined) { if (p.pay === '轉帳') trRate = num(p.rate); else cashRate = num(p.rate); }
    if (!cashRate && !trRate) { out.missing.push(`${name} ${hrs(min)}h`); return; }
    if (trRate) out.transfer.push(`${name} ${hrs(min)}h × $${money(trRate)}`);
    if (!cashRate) return;
    const w = Math.round(min / 60 * cashRate);
    out.total += w;
    out.rows.push({ name, h: hrs(min), rate: cashRate, w });
  });
  return out;
}

function renderWageCheck(state) {
  const box = $('wageCheck');
  box.hidden = false;
  if (state === 'loading') { box.className = 'wagecheck muted'; box.textContent = '讀取這天的排班…'; return; }
  if (state === 'error' || !expected) { box.className = 'wagecheck muted'; box.textContent = '讀不到排班資料，無法比對'; return; }
  if (expected.none) { box.className = 'wagecheck muted'; box.textContent = '這天沒有排班，無法比對現金薪資'; return; }

  const v = $('wage').value.trim();
  const entered = v === '' ? null : Number(v);
  let verdict = '', cls = 'wagecheck';
  const fill = entered === expected.total ? '' : ` <button type="button" id="wageFill" class="fill">帶入 $${money(expected.total)}</button>`;
  if (entered == null) {
    verdict = `<b>排班應付現金薪資 $${money(expected.total)}</b>`;
  } else if (entered === expected.total) {
    cls += ' ok';
    verdict = `<b>✓ 與排班相符</b>（$${money(expected.total)}）`;
  } else {
    cls += ' warn';
    const diff = entered - expected.total;
    verdict = `<b>⚠ 與排班不符：${diff > 0 ? '多' : '少'} $${money(Math.abs(diff))}</b>`;
  }
  const detail = [];
  if (expected.rows.length) {
    detail.push(`<table class="wtable"><thead><tr><th>人名</th><th>時數</th><th>時薪</th><th>總額</th></tr></thead><tbody>` +
      expected.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.h}</td><td>$${money(r.rate)}</td><td>$${money(r.w)}</td></tr>`).join('') +
      (expected.rows.length > 1 ? `</tbody><tfoot><tr><td colspan="3">合計</td><td>$${money(expected.total)}</td></tr></tfoot>` : '</tbody>') +
      '</table>');
  }
  if (expected.missing.length) detail.push(`<span class="miss">沒填時薪，未計入：${esc(expected.missing.join('、'))}</span>`);
  if (expected.transfer.length) detail.push(`<span class="tr">轉帳的部分不列入：${esc(expected.transfer.join('、'))}</span>`);
  box.className = cls;
  box.innerHTML = verdict + fill + (detail.length ? `<div class="detail">${detail.join('')}</div>` : '');
}

// ---------- 送出 ----------
function readAmounts() {
  const out = {};
  FIELDS.forEach(id => {
    const v = $(id).value.trim();
    out[id] = v === '' ? 0 : Number(v);
  });
  return out;
}

function nowStamp() {
  const n = new Date(), p = U.pad;
  return `${n.getFullYear()}/${p(n.getMonth() + 1)}/${p(n.getDate())} ${p(n.getHours())}:${p(n.getMinutes())}`;
}

function updateTotal() {
  const a = readAmounts();
  const vals = INCOME.map(k => a[k]);
  const bad = vals.some(n => isNaN(n) || n < 0);
  $('total').textContent = bad ? '—' : money(vals.reduce((s, n) => s + n, 0));
}

function showMsg(type, html) {
  const m = $('revMsg');
  m.className = 'msg ' + type;
  m.innerHTML = html;
  m.hidden = false;
}

async function submit(force) {
  const a = readAmounts();
  const vals = FIELDS.map(k => a[k]);
  if (vals.some(n => isNaN(n) || n < 0 || !Number.isInteger(n))) return showMsg('err', '金額請填 0 以上的整數');
  if (vals.every(n => n === 0)) return showMsg('err', '請至少填一個金額');
  const d = $('date').value;
  if (!d) return showMsg('err', '請選擇營業日期');

  const btn = $('revSubmit');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = '送出中…';
  $('revMsg').hidden = true;
  try {
    const r = await Api.call({
      action: 'add', date: d, ...a, note: $('note').value.trim(),
      force: force || existing,
      expectedWage: expected && !expected.none ? expected.total : ''
    }, settings);
    if (r.ok) {
      let html = `已${existing ? '更新' : '寫入'} ${esc(U.fdw(d))}（工作表1 ${esc(r.cell)}），收入合計 ${money(r.income)} 元`;
      if (r.wage) html += `，Wage ${money(r.wage)} 元`;
      if (r.created) html += `<br>已自動新增「${esc(r.month)}」月份表`;
      showMsg('ok', html);
      existing = true;
      filled = { at: nowStamp(), by: settings.name };
      renderWho();
      setDayState('existing');
      Months.reload(d);
      $('note').value = '';
      loadRecent();
    } else if (r.duplicate) {
      const e = r.existing || {};
      const show = v => (v === '' || v == null ? '-' : money(v));
      showMsg('warn',
        `${esc(U.fdw(d))} 已經有資料：Card ${show(e.card)}、Cash ${show(e.cash)}、` +
        `Panda ${show(e.panda)}、Wage ${show(e.wage)}。要用這次的數字覆蓋嗎？` +
        `<div class="btns"><button type="button" class="primary" id="revYes">覆蓋</button>` +
        `<button type="button" class="ghost" id="revNo">取消</button></div>`);
      $('revYes').onclick = () => submit(true);
      $('revNo').onclick = () => ($('revMsg').hidden = true);
    } else {
      showMsg('err', esc(r.error || '送出失敗'));
    }
  } catch (e) {
    showMsg('err', esc(e.message));
  } finally {
    btn.disabled = false;
    if (btn.textContent === '送出中…') btn.textContent = existing ? '更新' : label;
  }
}

async function loadRecent() {
  try {
    const r = await Api.call({ action: 'recent' }, settings);
    if (!r.ok || !r.rows || !r.rows.length) { $('recentBox').hidden = true; return; }
    $('recent').innerHTML = r.rows
      .map(x => `<li data-date="${esc(x.date)}" title="按一下打開這天"><span>${esc(/^\d{4}-\d{2}-\d{2}$/.test(x.date) ? U.fdw(x.date) : x.date)}${x.action === '覆蓋' ? '（覆蓋）' : ''}</span><span>${money(x.total)}</span></li>`)
      .join('');
    $('recent').onclick = e => { const li = e.target.closest('li[data-date]'); if (li) setDate(li.dataset.date); };
    $('recentBox').hidden = false;
  } catch (e) {
    // 讀不到最近記錄不影響填寫
  }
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
    ? items.map(x => `<li><span class="n">${x.cat ? `<i class="cat">${esc(x.cat)}</i>` : ''}${esc(x.item)}</span><span class="p">${esc(x.pay)}</span>` +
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
    const r = await Api.call({ action: 'expense.add', date: d, item, amount, pay: $('expPay').value, cat }, settings);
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
