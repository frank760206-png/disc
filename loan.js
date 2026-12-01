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
    if (!r.ok) throw new Error(r.error || '讀取失敗');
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
  $('lBalSub').textContent = `已還 ${pct(1 - bal / d.loan.principal)}`;
  $('lRate').textContent = pct(now.rate);
  $('lRateSub').textContent = `央行基準利率 ${pct(now.base)} + 1%`;
  if (firstOpen) {
    $('lDueLabel').textContent = dueRows.length > 1 ? `應繳（${dueRows.length} 期未繳）` : (firstOpen.kind === 'due' ? '本月應繳' : '下期應繳');
    $('lDue').textContent = aud(firstOpen.amount);
    $('lDueSub').textContent = `第 ${firstOpen.n} 期・${ymLabel(firstOpen.ym)}｜本金 ${aud(firstOpen.principal)} + 利息 ${aud(firstOpen.interest)}`;
  } else {
    $('lDueLabel').textContent = '本月應繳';
    $('lDue').textContent = '已還清';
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
    msgs.push(`央行 ${ymd(now.since)} ${up ? '調升' : '調降'}基準利率到 ${pct(now.base)}，房貸年利率從上次繳款用的 ${pct(last.rate)} 變成 <b>${pct(now.rate)}</b>，應繳金額已照新利率計算。`);
  }
  if (d.fetchError === 'needAuth') {
    const lastRate = d.rates[d.rates.length - 1];
    msgs.push(`還沒開啟自動抓央行利率，目前用內建的利率表（最新一筆 ${lastRate ? ymd(lastRate.date) : '—'}）。`);
  } else if (d.fetchError) {
    msgs.push(`央行利率暫時抓不到：${esc(d.fetchError)} <button type="button" id="lRefresh" class="ghost small">重試</button>`);
  }
  box.className = 'loanalert';
  box.innerHTML = msgs.map(m => `<p>${m}</p>`).join('');
  box.hidden = !msgs.length;
}

const KIND = { paid: ['已繳', 'paid'], temp: ['暫存', 'temp'], due: ['應繳', 'due'], plan: ['預估', 'plan'] };

function renderList() {
  const rows = L.rows || [];
  const cur = L.next ? L.next.n : (rows.length ? rows[rows.length - 1].n : 0);
  const lastPaid = L.data.payments[L.data.payments.length - 1];
  let show = rows;
  if (!L.showAll) {
    const i = rows.findIndex(r => r.n === cur);
    show = rows.slice(Math.max(0, i - 4), i + 5);
  }
  $('lAll').textContent = L.showAll ? `只看前後幾期` : `顯示全部 ${rows.length} 期`;
  $('lList').innerHTML = `<table class="ltable"><thead><tr><th>期</th><th>日期</th><th>狀態</th><th class="num">金額</th><th class="num">餘額</th><th></th></tr></thead><tbody>` +
    show.map(r => {
      const [label, cls] = KIND[r.kind];
      const date = r.date ? ymd(r.date) : ymLabel(r.ym);
      const canUndo = lastPaid && r.n === lastPaid.n && lastPaid.source !== '原表';
      const sub = r.kind === 'paid' || r.kind === 'temp'
        ? (r.extra ? `<small>提前還本 ${aud(r.extra)}</small>` : '')
        : `<small>利息 ${aud(r.interest)}</small>`;
      return `<tr class="${r.n === cur ? 'cur' : ''} k-${cls}"><td>${r.n}${r.n === cur ? '<i class="curtag">本期</i>' : ''}</td><td>${esc(date)}</td>` +
        `<td><span class="pill ${cls}">${label}</span></td><td class="num">${aud(r.amount)}${sub}</td><td class="num muted">${aud(r.balance)}</td>` +
        `<td>${canUndo ? `<button type="button" class="del" data-undo="${r.n}" title="刪除這筆登記">×</button>` : ''}</td></tr>`;
    }).join('') + '</tbody></table>';
}

function renderDeposit() {
  const d = L.data, today = d.today;
  const items = d.payments.filter(p => p.status === '暫存');
  let total = 0, int = 0, usedRef = false;
  $('dItems').innerHTML = items.map(p => {
    const x = depositInterest(p, today);
    total += p.amount; int += x.interest; usedRef = usedRef || x.usedRef;
    return `<li><span>第 ${p.n} 期・${esc(ymd(p.date))} 存入</span><span class="num">${aud(p.amount)}</span><span class="num muted">${x.days} 天・利息 ${aud(x.interest)}</span></li>`;
  }).join('') || '<li class="empty">目前沒有暫存的款項</li>';
  $('dTotal').textContent = aud(total);
  $('dInt').textContent = aud(int);
  const rec = rateOn(d.depositRates, today);
  if (rec) {
    $('dRate').textContent = pct(rec.rate);
    $('dRateSub').innerHTML = `${ymd(rec.date)} 起` + (usedRef ? '・較早的天數用參考值計算' : '');
  } else {
    $('dRate').innerHTML = `${pct(d.depositRef.rate)} <i class="reftag">參考值</i>`;
    $('dRateSub').textContent = d.depositRef.fallback
      ? '還沒設定利率，先用原表的 5.3% 計算'
      : `還沒設定利率，先用央行公布的 12 個月定存平均利率（${d.depositRef.asOf}）`;
  }
  const hist = d.depositRates || [];
  $('dRateHist').textContent = hist.length ? '利率紀錄：' + hist.map(r => `${ymd(r.date)} 起 ${pct(r.rate)}`).join('、') : '';
}

// ---------- 登記繳款 ----------
function openPay() {
  const f = $('lPayForm');
  if (!f.hidden) { f.hidden = true; return; }
  f.hidden = false;
  const dueCount = (L.rows || []).filter(r => r.kind === 'due').length;
  const max = Math.min(12, (L.rows || []).filter(r => r.kind === 'due' || r.kind === 'plan').length);
  $('lPayCount').innerHTML = Array.from({ length: max }, (_, i) => `<option value="${i + 1}">${i + 1} 期${i + 1 === dueCount && dueCount > 1 ? '（目前未繳的全部）' : ''}</option>`).join('');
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
  $('lPayTitle').textContent = count > 1 ? `登記第 ${n0}～${n0 + count - 1} 期繳款` : `登記第 ${n0} 期繳款`;
  let line = `年利率 ${pct(rt.rate)}・${count > 1 ? `${count} 期共應繳` : '應繳'} ${aud(sp.need)}`;
  if (count > 1) line += '<br>' + sp.rows.map((r, i) => `第 ${n0 + i} 期 ${aud(r.due)}（利息 ${aud(r.interest)}）`).join('<br>');
  else line += `（本金 ${aud(dueFor(prev, rt.rate).principal)} + 利息 ${aud(sp.rows[0].interest)}）`;
  const extra = r2(amt - sp.need);
  if (extra > 0.004) line += `<br><b>多繳 ${aud(extra)}，全部提前還本金</b>，餘額變成 ${aud(sp.rows[sp.rows.length - 1].balance)}`;
  else if (extra < -0.004) line += `<br><span class="warnText">比應繳少 ${aud(-extra)}${count > 1 ? '，請確認金額或減少期數' : '，本金會少還這麼多'}</span>`;
  $('lPayPreview').innerHTML = line;
  L.payShort = count > 1 && extra < -0.004;
}

async function savePay() {
  const amount = Number($('lPayAmt').value), date = $('lPayDate').value;
  const m = $('lPayMsg');
  const show = (t, x) => { m.className = 'msg ' + t; m.textContent = x; m.hidden = false; };
  if (!date) return show('err', '請選繳款日期');
  if (!(amount > 0)) return show('err', '請填金額');
  if (L.payShort) return show('err', '金額不夠繳這幾期，請確認金額或減少期數');
  const count = Number($('lPayCount').value) || 1;
  $('lPaySave').disabled = true;
  show('ok', '存檔中…');
  try {
    const n0 = L.next.n;
    await load({ action: 'loan.pay', date, amount, count, status: $('lPayStatus').value, note: $('lPayNote').value.trim() });
    $('lPayForm').hidden = true;
    toast(count > 1 ? `已登記第 ${n0}～${n0 + count - 1} 期，共 ${aud(amount)}` : `已登記第 ${n0} 期 ${aud(amount)}`);
  } catch (e) {
    show('err', e.message);
  } finally {
    $('lPaySave').disabled = false;
  }
}

// 刪除最後一筆登記：要按兩次
async function undo(n, btn) {
  if (!btn.classList.contains('confirm')) {
    btn.classList.add('confirm'); btn.textContent = '確定刪除？';
    return;
  }
  btn.disabled = true;
  try {
    await load({ action: 'loan.undo', n });
    toast(`已刪除第 ${n} 期的登記`);
  } catch (e) {
    btn.disabled = false;
    toast(e.message);
  }
}

async function saveDepRate() {
  const rate = Number($('dRateIn').value), date = $('dRateDate').value;
  const m = $('dMsg');
  const show = (t, x) => { m.className = 'msg ' + t; m.textContent = x; m.hidden = !x; };
  if (!(rate >= 0) || $('dRateIn').value === '') return show('err', '請填年利率，例如 5.3');
  if (!date) return show('err', '請選生效日');
  try {
    await load({ action: 'loan.depositRate', date, rate: rate / 100 });
    $('dRateForm').hidden = true;
    show('ok', `定存利率 ${date.replace(/-/g, '/')} 起改成 ${rate}%，之前的天數照舊利率計算`);
  } catch (e) {
    show('err', e.message);
  }
}

async function refresh() {
  try { await load({ action: 'loan.refresh' }); toast('已更新央行利率'); } catch (e) { toast(e.message); }
}

function toast(t) {
  const el = $('toast');
  if (!el) return;
  el.textContent = t; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 2600);
}

window.Loan = { shown, _calc: { dueFor, depositInterest, schedule } };
})();
