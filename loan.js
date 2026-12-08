// ============ 房貸（澳洲借款）：全部用澳幣 ============
// 每期本金固定 861.26，利息＝上期餘額 × 年利率 ÷ 12，年利率＝繳款日當天的央行基準利率 + 1%。
// 多繳的部分全部提前還本金，每期本金不變，讓還款提早結束。
(() => {
const $ = id => document.getElementById(id);
const { pad, todayStr, esc } = U;
const L = { settings: null, data: null, showAll: false, bound: false, seq: 0 };

const r2 = n => Math.round(n * 100) / 100;
const aud = n => '$' + Number(n || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = r => (Math.round(r * 10000) / 100).toFixed(2).replace(/\.?0+$/, '') + '%';
const ymd = s => s.replace(/-/g, '/');
const ymLabel = ym => `${ym.slice(0, 4)}/${Number(ym.slice(5))}`;
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00') - new Date(a + 'T00:00')) / 86400000);

function rateOn(table, date) {
  let hit = null;
  (table || []).forEach(r => { if (r.date <= date) hit = r; });
  return hit;
}

// ---------- 計算 ----------
function loanRate(date) {
  const b = rateOn(L.data.rates, date);
  return { base: b ? b.rate : 0, rate: Math.round(((b ? b.rate : 0) + L.data.loan.margin) * 10000) / 10000, since: b ? b.date : '' };
}

// 一期要繳多少：上期餘額 → 利息、本金、應繳
function dueFor(balance, rate) {
  const interest = r2(balance * rate / 12);
  const principal = r2(Math.min(balance, L.data.loan.monthly));
  return { interest, principal, total: r2(interest + principal) };
}

// 把已繳、應繳、預估排成一條時間線
function schedule() {
  const d = L.data, today = d.today, thisYm = today.slice(0, 7);
  const paid = d.payments.map(p => ({ ...p, kind: p.status === '暫存' ? 'temp' : 'paid', ym: addMonths(d.loan.firstDue, p.n - 1) }));
  const last = paid[paid.length - 1];
  let bal = last ? last.balance : d.loan.principal;
  let n = last ? last.n + 1 : 1;
  const now = loanRate(today);
  const rows = paid.slice();
  let guard = 0;
  while (bal > 0.005 && guard++ < 400) {
    const ym = addMonths(d.loan.firstDue, n - 1);
    const due = dueFor(bal, now.rate);
    bal = r2(bal - due.principal);
    rows.push({ n, ym, kind: ym <= thisYm ? 'due' : 'plan', amount: due.total, interest: due.interest, principal: due.principal, balance: bal, rate: now.rate });
    n++;
  }
  return rows;
}

// 暫存帳款的利息：每筆從存入那天開始按日累計，利率依「利率紀錄」分段
function depositInterest(item, today) {
  const recs = L.data.depositRates || [];
  const ref = L.data.depositRef.rate;
  // 找出這段期間內所有換利率的日子
  const cuts = [item.date].concat(recs.map(r => r.date).filter(x => x > item.date && x < today)).concat([today]);
  let sum = 0, usedRef = false;
  for (let i = 0; i < cuts.length - 1; i++) {
    const rec = rateOn(recs, cuts[i]);
    const rate = rec ? rec.rate : ref;
    if (!rec) usedRef = true;
    sum += item.amount * rate * daysBetween(cuts[i], cuts[i + 1]) / 365;
  }
  return { interest: r2(sum), usedRef, days: Math.max(0, daysBetween(item.date, today)) };
}

// ---------- 畫面 ----------
async function bind() {
  if (L.bound) return;
  L.bound = true;
  $('lPayBtn').onclick = () => openPay();
  $('lPayCancel').onclick = () => ($('lPayForm').hidden = true);
  $('lPayForm').onsubmit = e => { e.preventDefault(); savePay(); };
  ['lPayDate', 'lPayAmt'].forEach(id => $(id).addEventListener('input', preview));
  $('lPayCount').addEventListener('change', () => preview(true));
  $('lAll').onclick = () => { L.showAll = !L.showAll; renderList(); };
  $('lList').addEventListener('click', e => {
    const b = e.target.closest('button[data-undo]');
    if (b) undo(+b.dataset.undo, b);
  });
  $('dRateBtn').onclick = () => {
    const f = $('dRateForm'); f.hidden = !f.hidden;
    if (!f.hidden) { $('dRateDate').value = L.data.today; $('dRateIn').value = ''; $('dRateIn').focus(); }
  };
  $('dRateCancel').onclick = () => ($('dRateForm').hidden = true);
  $('dRateForm').onsubmit = e => { e.preventDefault(); saveDepRate(); };
  $('loanAlert').addEventListener('click', e => { if (e.target.id === 'lRefresh') refresh(); });
}

async function shown(settings) {
  L.settings = settings;
  await bind();
  load({ action: 'loan.get' });
}

async function load(body, after) {
  const seq = ++L.seq;
  try {
    const r = await Api.call(body, L.settings);
    if (seq !== L.seq) return r;
    if (!r.ok) throw new Error(r.error || 'Load failed');
    L.data = r;
    render();
    if (after) after(r);
    return r;
  } catch (e) {
    if (seq !== L.seq) return;
    if (!L.data) {
      $('loanAlert').className = 'loanalert err';
      $('loanAlert').textContent = e.message;
      $('loanAlert').hidden = false;
    }
    throw e;
  }
}

function render() {
  const d = L.data;
  const rows = schedule();
  const last = d.payments[d.payments.length - 1];
  const bal = last ? last.balance : d.loan.principal;
  const now = loanRate(d.today);
  const firstOpen = rows.find(r => r.kind === 'due' || r.kind === 'plan');
  const dueRows = rows.filter(r => r.kind === 'due');
  L.rows = rows; L.next = firstOpen; L.now = now;

  // 摘要
  $('lBal').textContent = aud(bal);
  $('lBalSub').textContent = `${pct(1 - bal / d.loan.principal)} repaid`;
  $('lRate').textContent = pct(now.rate);
  $('lRateSub').textContent = `RBA ${pct(now.base)} + 1%`;
  if (firstOpen) {
    $('lDueLabel').textContent = dueRows.length > 1 ? `Due (${dueRows.length} unpaid)` : (firstOpen.kind === 'due' ? 'Due' : 'Next due');
    $('lDue').textContent = aud(firstOpen.amount);
    $('lDueSub').textContent = `#${firstOpen.n} · ${ymLabel(firstOpen.ym)} | principal ${aud(firstOpen.principal)} + interest ${aud(firstOpen.interest)}`;
  } else {
    $('lDueLabel').textContent = 'Due';
    $('lDue').textContent = 'Paid off';
    $('lDueSub').textContent = '';
  }
  $('lPayBtn').disabled = !firstOpen;

  renderAlert(last, now);
  renderList();
  renderDeposit();
  if (!$('lPayForm').hidden) preview();
}

// 利率變動、還沒授權抓利率時的提示
function renderAlert(last, now) {
  const d = L.data, box = $('loanAlert'), msgs = [];
  if (last && Math.abs(last.rate - now.rate) > 1e-9 && now.since > last.date) {
    const up = now.rate > last.rate;
    msgs.push(`RBA ${up ? 'raised' : 'cut'} the cash rate to ${pct(now.base)} on ${ymd(now.since)}. Loan rate changed from ${pct(last.rate)} to <b>${pct(now.rate)}</b>; amounts use the new rate.`);
  }
  if (d.fetchError === 'needAuth') {
    const lastRate = d.rates[d.rates.length - 1];
    msgs.push(`Auto RBA updates are off; using built-in rates (latest ${lastRate ? ymd(lastRate.date) : '—'}).`);
  } else if (d.fetchError) {
    msgs.push(`Could not fetch RBA rate: ${esc(d.fetchError)} <button type="button" id="lRefresh" class="ghost small">Retry</button>`);
  }
  box.className = 'loanalert';
  box.innerHTML = msgs.map(m => `<p>${m}</p>`).join('');
  box.hidden = !msgs.length;
}

const KIND = { paid: ['Paid', 'paid'], temp: ['Held', 'temp'], due: ['Due', 'due'], plan: ['Est.', 'plan'] };

function renderList() {
  const rows = L.rows || [];
  const cur = L.next ? L.next.n : (rows.length ? rows[rows.length - 1].n : 0);
  const lastPaid = L.data.payments[L.data.payments.length - 1];
  let show = rows;
  if (!L.showAll) {
    const i = rows.findIndex(r => r.n === cur);
    show = rows.slice(Math.max(0, i - 4), i + 5);
  }
  $('lAll').textContent = L.showAll ? `Show fewer` : `Show all ${rows.length}`;
  $('lList').innerHTML = `<table class="ltable"><thead><tr><th>#</th><th>Date</th><th>Status</th><th class="num">Amount</th><th class="num">Balance</th><th></th></tr></thead><tbody>` +
    show.map(r => {
      const [label, cls] = KIND[r.kind];
      const date = r.date ? ymd(r.date) : ymLabel(r.ym);
      const canUndo = lastPaid && r.n === lastPaid.n && lastPaid.source !== '原表';
      const sub = r.kind === 'paid' || r.kind === 'temp'
        ? (r.extra ? `<small>extra ${aud(r.extra)}</small>` : '')
        : `<small>int. ${aud(r.interest)}</small>`;
      return `<tr class="${r.n === cur ? 'cur' : ''} k-${cls}"><td>${r.n}${r.n === cur ? '<i class="curtag">now</i>' : ''}</td><td>${esc(date)}</td>` +
        `<td><span class="pill ${cls}">${label}</span></td><td class="num">${aud(r.amount)}${sub}</td><td class="num muted">${aud(r.balance)}</td>` +
        `<td>${canUndo ? `<button type="button" class="del" data-undo="${r.n}" title="Delete">×</button>` : ''}</td></tr>`;
    }).join('') + '</tbody></table>';
}

function renderDeposit() {
  const d = L.data, today = d.today;
  const items = d.payments.filter(p => p.status === '暫存');
  let total = 0, int = 0, usedRef = false;
  $('dItems').innerHTML = items.map(p => {
    const x = depositInterest(p, today);
    total += p.amount; int += x.interest; usedRef = usedRef || x.usedRef;
    return `<li><span>#${p.n} · ${esc(ymd(p.date))}</span><span class="num">${aud(p.amount)}</span><span class="num muted">${x.days} d · int. ${aud(x.interest)}</span></li>`;
  }).join('') || '<li class="empty">No held funds</li>';
  $('dTotal').textContent = aud(total);
  $('dInt').textContent = aud(int);
  const rec = rateOn(d.depositRates, today);
  if (rec) {
    $('dRate').textContent = pct(rec.rate);
    $('dRateSub').innerHTML = `from ${ymd(rec.date)}` + (usedRef ? ' · earlier days use reference rate' : '');
  } else {
    $('dRate').innerHTML = `${pct(d.depositRef.rate)} <i class="reftag">ref.</i>`;
    $('dRateSub').textContent = d.depositRef.fallback
      ? 'No rate set; using 5.3% from the original sheet'
      : `No rate set; using RBA 12-month deposit average (${d.depositRef.asOf})`;
  }
  const hist = d.depositRates || [];
  $('dRateHist').textContent = hist.length ? 'History: ' + hist.map(r => `${pct(r.rate)} from ${ymd(r.date)}`).join(', ') : '';
}

// ---------- 登記繳款 ----------
function openPay() {
  const f = $('lPayForm');
  if (!f.hidden) { f.hidden = true; return; }
  f.hidden = false;
  const dueCount = (L.rows || []).filter(r => r.kind === 'due').length;
  const max = Math.min(12, (L.rows || []).filter(r => r.kind === 'due' || r.kind === 'plan').length);
  $('lPayCount').innerHTML = Array.from({ length: max }, (_, i) => `<option value="${i + 1}">${i + 1}${i + 1 === dueCount && dueCount > 1 ? ' (all unpaid)' : ''}</option>`).join('');
  $('lPayCount').value = '1';
  $('lPayDate').value = L.data.today;
  $('lPayStatus').value = '已繳';
  $('lPayNote').value = '';
  $('lPayMsg').hidden = true;
  preview(true);
  $('lPayAmt').focus();
}

// 一次繳好幾期：從最早沒繳的那期開始，一期一期扣，最後一期拿剩下的（多的算提前還本金）
function split(prev, rate, count, amount) {
  const out = [];
  let bal = prev, left = amount, need = 0;
  for (let k = 0; k < count && bal > 0.005; k++) {
    const due = dueFor(bal, rate);
    const last = k === count - 1;
    const pay = last ? r2(left) : due.total;
    need = r2(need + due.total);
    const principal = r2(Math.min(bal, pay - due.interest));
    out.push({ amount: pay, interest: due.interest, principal, extra: r2(Math.max(0, pay - due.total)), due: due.total, balance: r2(bal - principal) });
    bal = r2(bal - principal); left = r2(left - pay);
  }
  return { rows: out, need };
}

// 依繳款日當天的利率試算：利息、本金、提前還本
function preview(setAmount) {
  if (!L.next) return;
  const last = L.data.payments[L.data.payments.length - 1];
  const prev = last ? last.balance : L.data.loan.principal;
  const date = $('lPayDate').value || L.data.today;
  const rt = loanRate(date);
  const count = Number($('lPayCount').value) || 1;
  if (setAmount === true) $('lPayAmt').value = split(prev, rt.rate, count, 0).need.toFixed(2);
  const amt = Number($('lPayAmt').value) || 0;
  const sp = split(prev, rt.rate, count, amt);
  const n0 = L.next.n;
  $('lPayTitle').textContent = count > 1 ? `Pay #${n0}–${n0 + count - 1}` : `Pay #${n0}`;
  let line = `Rate ${pct(rt.rate)} · ${count > 1 ? `${count} periods due` : 'due'} ${aud(sp.need)}`;
  if (count > 1) line += '<br>' + sp.rows.map((r, i) => `#${n0 + i} ${aud(r.due)} (int. ${aud(r.interest)})`).join('<br>');
  else line += ` (principal ${aud(dueFor(prev, rt.rate).principal)} + interest ${aud(sp.rows[0].interest)})`;
  const extra = r2(amt - sp.need);
  if (extra > 0.004) line += `<br><b>Extra ${aud(extra)} goes to principal</b>; balance ${aud(sp.rows[sp.rows.length - 1].balance)}`;
  else if (extra < -0.004) line += `<br><span class="warnText">Short by ${aud(-extra)}${count > 1 ? '. Check the amount or fewer periods' : '; less principal repaid'}</span>`;
  $('lPayPreview').innerHTML = line;
  L.payShort = count > 1 && extra < -0.004;
}

async function savePay() {
  const amount = Number($('lPayAmt').value), date = $('lPayDate').value;
  const m = $('lPayMsg');
  const show = (t, x) => { m.className = 'msg ' + t; m.textContent = x; m.hidden = false; };
  if (!date) return show('err', 'Pick a date');
  if (!(amount > 0)) return show('err', 'Enter an amount');
  if (L.payShort) return show('err', 'Not enough for these periods');
  const count = Number($('lPayCount').value) || 1;
  $('lPaySave').disabled = true;
  show('ok', 'Saving…');
  try {
    const n0 = L.next.n;
    await load({ action: 'loan.pay', date, amount, count, status: $('lPayStatus').value, note: $('lPayNote').value.trim() });
    $('lPayForm').hidden = true;
    toast(count > 1 ? `Recorded #${n0}–${n0 + count - 1}, ${aud(amount)}` : `Recorded #${n0} ${aud(amount)}`);
  } catch (e) {
    show('err', e.message);
  } finally {
    $('lPaySave').disabled = false;
  }
}

// 刪除最後一筆登記：要按兩次
async function undo(n, btn) {
  if (!btn.classList.contains('confirm')) {
    btn.classList.add('confirm'); btn.textContent = 'Delete?';
    return;
  }
  btn.disabled = true;
  try {
    await load({ action: 'loan.undo', n });
    toast(`Deleted #${n}`);
  } catch (e) {
    btn.disabled = false;
    toast(e.message);
  }
}

async function saveDepRate() {
  const rate = Number($('dRateIn').value), date = $('dRateDate').value;
  const m = $('dMsg');
  const show = (t, x) => { m.className = 'msg ' + t; m.textContent = x; m.hidden = !x; };
  if (!(rate >= 0) || $('dRateIn').value === '') return show('err', 'Enter a rate, e.g. 5.3');
  if (!date) return show('err', 'Pick a date');
  try {
    await load({ action: 'loan.depositRate', date, rate: rate / 100 });
    $('dRateForm').hidden = true;
    show('ok', `Deposit rate ${rate}% from ${date.replace(/-/g, '/')}`);
  } catch (e) {
    show('err', e.message);
  }
}

async function refresh() {
  try { await load({ action: 'loan.refresh' }); toast('RBA rate updated'); } catch (e) { toast(e.message); }
}

function toast(t) {
  const el = $('toast');
  if (!el) return;
  el.textContent = t; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 2600);
}

window.Loan = { shown, _calc: { dueFor, depositInterest, schedule } };
})();
