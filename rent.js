// ============ 租屋（澳洲三間套房）：全部用澳幣 ============
// 每週租金；「已繳到」從租約的起算日往後推：每筆收款 ÷ 週租金，不滿一週的錢留著累計。
// 同一位房客連續的幾段租約（調租金）合併算一個租期；兩個租期中間沒人住就是空房。
(() => {
const $ = id => document.getElementById(id);
const { pad, todayStr, esc } = U;
const S = { settings: null, data: null, bound: false, seq: 0, ym: '', open: null, form: null, delAsk: '' };
const SYS_START = '2026-12-01';   // 系統記錄開始：之前的空房不算
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const r2 = n => Math.round(n * 100) / 100;
const aud = n => (Math.round(n || 0) < 0 ? '−$' : '$') + Math.abs(Math.round(n || 0)).toLocaleString('en-AU');
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diffDays = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
const fd = s => s ? `${Number(s.slice(8))} ${MON[Number(s.slice(5, 7)) - 1]}` : '';
const fdy = s => s ? `${fd(s)} ${s.slice(0, 4)}` : '';
const ymLabel = ym => `${MON[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

// 住了多久：X y X m X d
function stayLen(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  let y = y2 - y1, m = m2 - m1, d = d2 - d1;
  if (d < 0) { m--; d += new Date(y2, m2 - 1, 0).getDate(); }
  if (m < 0) { y--; m += 12; }
  const out = [];
  if (y) out.push(`${y}y`);
  if (m) out.push(`${m}m`);
  if (d || !out.length) out.push(`${d}d`);
  return out.join(' ');
}

// ---------- 計算 ----------
// 把一間房的租約排成租期：同一位房客、日期接得上的幾段合成一個
function tenancies(room) {
  const segs = S.data.leases.filter(l => l.room === room).sort((a, b) => a.start < b.start ? -1 : 1);
  const out = [];
  segs.forEach(s => {
    const t = out[out.length - 1];
    if (t && t.tenant === s.tenant && t.end && addDays(t.end, 1) >= s.start) {
      t.segs.push(s); t.end = s.end;
    } else {
      out.push({ tenant: s.tenant, start: s.start, end: s.end, segs: [s] });
    }
  });
  return out;
}

function rentOn(t, day) {
  let r = t.segs[0].rent;
  t.segs.forEach(s => { if (s.start <= day) r = s.rent; });
  return Number(r) || 0;
}

// 一個租期的繳款狀況
function payState(t, room, all) {
  const today = S.data.today || todayStr();
  const first = t.segs.find(s => s.paidFrom);
  let paidTo = first ? first.paidFrom : addDays(t.start, -1);
  // 這個租期的收款：上一位房客退租之後、下一位入住之前（預付也算進來）
  const pays = S.data.records.filter(r => r.room === room && r.type === 'income' && (!all.prev || r.date > all.prev.end) && (!all.next || r.date < all.next.start))
    .sort((a, b) => a.date < b.date ? -1 : 1);
  let credit = pays.reduce((s, p) => s + p.amount, 0);
  const stop = t.end || null;
  let guard = 0;
  while (guard++ < 2000) {
    if (stop && paidTo >= stop) break;
    const r = rentOn(t, addDays(paidTo, 1));
    if (!(r > 0) || credit + 0.005 < r) break;
    credit -= r;
    paidTo = addDays(paidTo, 7);
  }
  credit = r2(credit);
  const until = stop && stop < today ? stop : today;
  const late = diffDays(paidTo, until);
  let owed = 0;
  if (late > 0) {
    const weeks = Math.ceil(late / 7);
    let d = paidTo;
    for (let i = 0; i < weeks; i++) { owed += rentOn(t, addDays(d, 1)); d = addDays(d, 7); }
    owed = r2(Math.max(0, owed - credit));
  }
  const ahead = diffDays(today, paidTo);
  const status = late > 0 ? 'late' : 'ok';
  return { paidTo, credit, late: Math.max(0, late), owed, ahead, status, last: pays[pays.length - 1] || null };
}

// 一間房目前的狀況
function roomInfo(code) {
  const today = S.data.today || todayStr();
  const ts = tenancies(code);
  const cur = ts.find(t => t.start <= today && (!t.end || t.end >= today)) || null;
  const next = ts.find(t => t.start > today) || null;
  const past = ts.filter(t => t.end && t.end < today);
  const idx = cur ? ts.indexOf(cur) : -1;
  const pay = cur ? payState(cur, code, { prev: ts[idx - 1], next: ts[idx + 1] }) : null;
  const seg = cur ? cur.segs.filter(s => s.start <= today).pop() || cur.segs[0] : null;
  return { code, ts, cur, next, past, pay, seg, vac: vacancies(code, ts) };
}

// 空房期間：只算系統開始之後；目前空著就算到今天
function vacancies(code, ts) {
  const today = S.data.today || todayStr();
  const out = [];
  let from = SYS_START;
  ts.forEach(t => {
    if (t.start > from && from <= today) {
      const to = addDays(t.start, -1) < today ? addDays(t.start, -1) : today;
      if (to >= from) out.push({ from, to, days: diffDays(from, to) + 1, open: false });
    }
    if (!t.end) { from = '9999-12-31'; return; }
    const nf = addDays(t.end, 1);
    if (nf > from) from = nf;
  });
  if (from <= today) out.push({ from, to: today, days: diffDays(from, today) + 1, open: true });
  return out;
}

function monthStats(ym) {
  const recs = S.data.records.filter(r => r.date.slice(0, 7) === ym);
  const n = S.data.rooms.length || 1;
  const per = {};
  S.data.rooms.forEach(r => (per[r.code] = { in: 0, out: 0 }));
  let inc = 0, exp = 0, shared = 0;
  recs.forEach(r => {
    if (r.type === 'income') { inc += r.amount; if (per[r.room]) per[r.room].in += r.amount; }
    else {
      exp += r.amount;
      if (r.room === S.data.shared) shared += r.amount;
      else if (per[r.room]) per[r.room].out += r.amount;
    }
  });
  Object.values(per).forEach(p => { p.share = r2(shared / n); p.net = r2(p.in - p.out - p.share); });
  return { inc: r2(inc), exp: r2(exp), net: r2(inc - exp), shared: r2(shared), per };
}

// ---------- 載入 ----------
async function shown(settings) {
  S.settings = settings;
  if (!S.ym) S.ym = todayStr().slice(0, 7);
  bind();
  await load({ action: 'rent.get' }).catch(() => {});
}

async function load(body) {
  const seq = ++S.seq;
  try {
    const r = await Api.call(body, S.settings);
    if (seq !== S.seq) return r;
    if (!r.ok) throw new Error(r.error || 'Load failed');
    r.today = r.today || todayStr();
    S.data = r;
    $('rentAlert').hidden = true;
    render();
    return r;
  } catch (e) {
    if (seq === S.seq && !S.data) {
      $('rentAlert').textContent = e.message;
      $('rentAlert').hidden = false;
    }
    throw e;
  }
}

function bind() {
  if (S.bound) return;
  S.bound = true;
  $('rentPrev').onclick = () => { S.ym = addMonths(S.ym, -1); render(); };
  $('rentNext').onclick = () => { S.ym = addMonths(S.ym, 1); render(); };
  const box = $('rentRooms');
  box.addEventListener('click', onClick);
  box.addEventListener('submit', onSubmit);
  box.addEventListener('change', onChange);
}

// ---------- 畫面 ----------
function render() {
  const d = S.data;
  if (!d) return;
  const st = monthStats(S.ym);
  $('rentMonth').textContent = ymLabel(S.ym);
  $('rentIn').textContent = aud(st.inc);
  $('rentOut').textContent = aud(st.exp);
  $('rentNet').textContent = aud(st.net);
  $('rentNet').className = st.net < 0 ? 'neg' : '';
  const thisYm = todayStr().slice(0, 7);
  $('rentNext').disabled = S.ym >= thisYm;

  $('rentCal').innerHTML = calendar();
  let h = '';
  d.rooms.forEach(room => { h += roomCard(room, roomInfo(room.code), st); });
  h += sharedCard(st);
  $('rentRooms').innerHTML = h;
  const f = $('rentRooms').querySelector('.rform input[autofocus]');
  if (f) f.focus();
}

function roomCard(room, info, st) {
  const p = st.per[room.code] || { in: 0, out: 0, share: 0, net: 0 };
  const open = S.open === room.code;
  const cur = info.cur, pay = info.pay;
  let body = '';
  if (cur) {
    const until = S.data.today;
    body += `<div class="rtenant"><b>${esc(cur.tenant)}</b><span class="hint">since ${fdy(cur.start)} · ${stayLen(cur.start, until)}</span></div>`;
    const cls = pay.status;
    body += `<div class="rpaid ${cls}"><b>${cls === 'late' ? 'Delay' : 'Paid'}</b>${cur.end ? `<span class="hint"> · leaving ${fd(cur.end)}</span>` : ''}</div>`;
  } else {
    const v = info.vac.find(x => x.open);
    body += `<div class="rtenant vacant"><b>Vacant</b>${v ? `<span class="hint">${v.days} day${v.days > 1 ? 's' : ''}</span>` : ''}</div>`;
    if (info.next) body += `<div class="hint">Next: ${esc(info.next.tenant)} from ${fdy(info.next.start)}</div>`;
  }
  body += `<div class="rmonth"><div><span>In</span><b>${aud(p.in)}</b></div><div><span>Out</span><b>${aud(p.out + p.share)}</b></div><div><span>Net</span><b class="${p.net < 0 ? 'neg' : ''}">${aud(p.net)}</b></div><div><span>Last paid</span><b>${pay && pay.last ? fd(pay.last.date) : '—'}</b></div></div>`;

  const rent = info.seg ? `${aud(info.seg.rent)}/wk` : '';
  const btns = cur || info.next
    ? `<button type="button" class="primary" data-act="pay" data-room="${room.code}">＋ Payment</button>`
    : `<button type="button" class="primary" data-act="lease" data-room="${room.code}">＋ Tenant</button>`;
  return `<article class="rcard ${cur ? pay.status : 'vacant'}${open ? ' open' : ''}" data-room="${room.code}">
    <header><h3>${esc(room.name)}<span class="rrent">${rent}</span></h3></header>
    ${body}
    <div class="ract">${btns}<button type="button" class="ghost" data-act="exp" data-room="${room.code}">＋ Expense</button><button type="button" class="ghost more" data-act="open" data-room="${room.code}">Details ${open ? '▾' : '▸'}</button></div>
    ${formFor(room.code)}
    ${open ? details(room, info) : ''}
  </article>`;
}

function sharedCard(st) {
  const code = S.data.shared;
  const open = S.open === code;
  const n = S.data.rooms.length || 1;
  return `<article class="rcard shared${open ? ' open' : ''}" data-room="${code}">
    <header><h3>Shared<span class="rrent hint">split ÷${n}</span></h3></header>
    <div class="rmonth"><div><span>Out</span><b>${aud(st.shared)}</b></div><div><span>Per room</span><b>${aud(st.shared / n)}</b></div></div>
    <div class="ract"><button type="button" class="ghost" data-act="exp" data-room="${code}">＋ Expense</button><button type="button" class="ghost more" data-act="open" data-room="${code}">Details ${open ? '▾' : '▸'}</button></div>
    ${formFor(code)}
    ${open ? details(null, null) : ''}
  </article>`;
}

// 月曆：這個月按週（一～日）排，每週每間房一格：✓ 已付、✗ 沒付、– 空房、○ 還沒到
function calendar() {
  const today = S.data.today;
  const first = S.ym + '-01';
  const last = addDays(addMonths(S.ym, 1) + '-01', -1);
  const dow = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7;
  let ws = addDays(first, -dow);
  const weeks = [];
  while (ws <= last) { weeks.push([ws, addDays(ws, 6)]); ws = addDays(ws, 7); }
  const rooms = S.data.rooms.map(r => {
    const ts = tenancies(r.code);
    return { r, ts: ts.map((t, i) => ({ t, pay: payState(t, r.code, { prev: ts[i - 1], next: ts[i + 1] }) })) };
  });
  let h = `<table class="rcal"><thead><tr><th>Week</th>${rooms.map(x => `<th>${esc(x.r.name)}</th>`).join('')}</tr></thead><tbody>`;
  weeks.forEach(([a, b]) => {
    const lbl = a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8))}–${fd(b)}` : `${fd(a)} – ${fd(b)}`;
    h += `<tr class="${a <= today && today <= b ? 'now' : ''}"><td>${lbl}</td>`;
    rooms.forEach(x => {
      const hit = x.ts.find(({ t }) => t.start <= b && (!t.end || t.end >= a));
      let c = 'vac', s = '–';
      if (hit) {
        const need = b < today ? (hit.t.end && hit.t.end < b ? hit.t.end : b) : null;
        if (need) { c = hit.pay.paidTo >= need ? 'yes' : 'no'; s = c === 'yes' ? '✓' : '✗'; }
        else if (a <= today) { c = hit.pay.paidTo >= today ? 'yes' : 'no'; s = c === 'yes' ? '✓' : '✗'; }
        else { c = hit.pay.paidTo >= a ? 'yes' : 'todo'; s = c === 'yes' ? '✓' : '○'; }
      }
      h += `<td class="${c}">${s}</td>`;
    });
    h += '</tr>';
  });
  return h + '</tbody></table>';
}

// 明細：依月份的紀錄、房客歷史、空房、租約管理
function details(room, info) {
  const code = room ? room.code : S.data.shared;
  const recs = S.data.records.filter(r => r.room === code).sort((a, b) => a.date < b.date ? 1 : -1);
  let h = '<div class="rdetail">';
  if (room) {
    h += '<div class="rsub"><h4>Tenants</h4><div class="rlinks">';
    h += `<button type="button" class="ghost small" data-act="lease" data-room="${code}">New tenant</button>`;
    if (info.cur && !info.cur.end) h += `<button type="button" class="ghost small" data-act="moveout" data-room="${code}">Move out</button>`;
    if (info.cur) h += `<button type="button" class="ghost small" data-act="change" data-room="${code}">Change rent</button>`;
    h += `<button type="button" class="ghost small" data-act="rename" data-room="${code}">Rename</button></div></div>`;
    if (!info.ts.length) h += '<p class="hint">No tenants yet.</p>';
    else {
      h += '<ul class="rlist">';
      info.ts.slice().reverse().forEach(t => {
        const end = t.end || S.data.today;
        h += `<li><div><b>${esc(t.tenant)}</b> <span class="hint">${fdy(t.start)} – ${t.end ? fdy(t.end) : 'now'} · ${stayLen(t.start, end < t.start ? t.start : end)}</span></div>`;
        t.segs.forEach(s => {
          const tag = s.bond !== '' && s.bond != null ? ` · bond ${aud(s.bond)}` : '';
          h += `<div class="rseg"><span>${fd(s.start)} → ${aud(s.rent)}/wk${tag}${s.paidFrom ? ` · paid to ${fd(s.paidFrom)} at start` : ''}${s.note ? ` · ${esc(s.note)}` : ''}</span>
            <span><button type="button" class="link" data-act="edit" data-id="${s.id}" data-room="${code}">Edit</button>${delBtn('lease:' + s.id)}</span></div>`;
        });
        h += '</li>';
      });
      h += '</ul>';
    }
    const yr = S.data.today.slice(0, 4);
    const yDays = info.vac.reduce((s, v) => {
      const a = v.from < yr + '-01-01' ? yr + '-01-01' : v.from;
      return a <= v.to && v.to.slice(0, 4) === yr ? s + diffDays(a, v.to) + 1 : s;
    }, 0);
    h += `<div class="rsub"><h4>Vacant</h4><span class="hint">${yDays} day${yDays === 1 ? '' : 's'} in ${yr}</span></div>`;
    if (info.vac.length) h += '<ul class="rlist">' + info.vac.slice().reverse().map(v => `<li><span>${fdy(v.from)} – ${v.open ? 'now' : fdy(v.to)}</span> <span class="hint">${v.days}d</span></li>`).join('') + '</ul>';
    else h += `<p class="hint">None since ${fdy(SYS_START)}.</p>`;
  }
  h += '<div class="rsub"><h4>Records</h4></div>';
  if (!recs.length) h += '<p class="hint">No records yet.</p>';
  else {
    let ym = '';
    h += '<table class="rtable"><tbody>';
    recs.forEach(r => {
      if (r.date.slice(0, 7) !== ym) {
        ym = r.date.slice(0, 7);
        const s = recs.filter(x => x.date.slice(0, 7) === ym);
        const i = r2(s.filter(x => x.type === 'income').reduce((a, x) => a + x.amount, 0));
        const o = r2(s.filter(x => x.type !== 'income').reduce((a, x) => a + x.amount, 0));
        h += `<tr class="rmhead"><td colspan="2">${ymLabel(ym)}</td><td class="num">${i ? '+' + aud(i) : ''}${i && o ? ' / ' : ''}${o ? '−' + aud(o) : ''}</td><td></td></tr>`;
      }
      const inc = r.type === 'income';
      const what = inc ? `Rent · ${esc(r.pay)}` : `${esc(r.cat || 'Expense')} · ${esc(r.pay)}`;
      h += `<tr><td>${fd(r.date)}</td><td>${what}${r.note ? `<small>${esc(r.note)}</small>` : ''}</td><td class="num ${inc ? 'in' : 'out'}">${inc ? '+' : '−'}${aud(r.amount)}</td><td>${delBtn('rec:' + r.id)}</td></tr>`;
    });
    h += '</tbody></table>';
  }
  return h + '</div>';
}

const delBtn = key => S.delAsk === key
  ? `<button type="button" class="del confirm" data-act="del" data-key="${key}">Delete?</button>`
  : `<button type="button" class="del" data-act="del" data-key="${key}" aria-label="Delete">×</button>`;

// ---------- 表單 ----------
function formFor(code) {
  const f = S.form;
  if (!f || f.room !== code) return '';
  const today = S.data.today;
  const msg = `<div class="msg" data-msg hidden></div>`;
  const btns = `<div class="row"><button type="submit" class="primary">Save</button><button type="button" class="ghost" data-act="cancel">Cancel</button></div>`;
  if (f.kind === 'pay' || f.kind === 'exp') {
    const inc = f.kind === 'pay';
    const info = inc ? roomInfo(code) : null;
    const amt = inc && info.seg ? info.seg.rent : '';
    const cats = S.data.cats.map(c => `<option${c === f.cat ? ' selected' : ''}>${esc(c)}</option>`).join('');
    return `<form class="rform" novalidate data-kind="${f.kind}">
      <h4>${inc ? 'Rent payment' : 'Expense'}</h4>
      <div class="rgrid">
        <div><label>Date</label><input name="date" type="date" value="${today}"></div>
        <div><label>Amount</label><input name="amount" class="amount" type="number" min="0" step="0.01" inputmode="decimal" value="${amt}" ${inc ? '' : 'autofocus'}></div>
        ${inc ? '' : `<div><label>Category</label><select name="cat">${cats}<option value="__new">＋ New…</option></select></div>`}
        <div><label>Paid by</label><div class="seg small paysw"><button type="button" data-pay="Cash" class="${f.pay === 'Cash' ? 'on' : ''}">Cash</button><button type="button" data-pay="Transfer" class="${f.pay === 'Transfer' ? 'on' : ''}">Transfer</button></div></div>
      </div>
      <label>Note</label><input name="note" type="text" maxlength="100">
      ${btns}${msg}</form>`;
  }
  if (f.kind === 'lease') {
    const l = f.lease || {};
    return `<form class="rform" novalidate data-kind="lease">
      <h4>${l.id ? 'Edit lease' : 'New tenant'}</h4>
      <div class="rgrid">
        <div class="wide"><label>Tenant</label><input name="tenant" type="text" maxlength="40" value="${esc(l.tenant || '')}" autofocus></div>
        <div><label>Move in</label><input name="start" type="date" value="${l.start || today}"></div>
        <div><label>Rent / week</label><input name="rent" class="amount" type="number" min="0" step="0.01" inputmode="decimal" value="${l.rent || ''}"></div>
        <div><label>Bond</label><input name="bond" class="amount" type="number" min="0" step="0.01" inputmode="decimal" value="${l.bond ?? ''}"></div>
        <div><label>Paid to (at start)</label><input name="paidFrom" type="date" value="${l.paidFrom || ''}"></div>
        ${l.id ? `<div><label>Move out</label><input name="end" type="date" value="${l.end || ''}"></div>` : ''}
      </div>
      <label>Note</label><input name="note" type="text" maxlength="100" value="${esc(l.note || '')}">
      <p class="hint">Paid to (at start): the date rent is already paid up to before the first payment here. Leave blank to count from move-in.</p>
      ${btns}${msg}</form>`;
  }
  if (f.kind === 'moveout') {
    return `<form class="rform" novalidate data-kind="moveout"><h4>Move out</h4>
      <div class="rgrid"><div><label>Last day</label><input name="end" type="date" value="${today}"></div></div>${btns}${msg}</form>`;
  }
  if (f.kind === 'change') {
    const info = roomInfo(code);
    return `<form class="rform" novalidate data-kind="change"><h4>Change rent</h4>
      <div class="rgrid"><div><label>From</label><input name="from" type="date" value="${today}"></div>
      <div><label>New rent / week</label><input name="rent" class="amount" type="number" min="0" step="0.01" inputmode="decimal" value="${info.seg ? info.seg.rent : ''}" autofocus></div></div>
      ${btns}${msg}</form>`;
  }
  if (f.kind === 'rename') {
    const room = S.data.rooms.find(r => r.code === code);
    return `<form class="rform" novalidate data-kind="rename"><h4>Rename room</h4>
      <div class="rgrid"><div class="wide"><label>Name</label><input name="roomName" type="text" maxlength="30" value="${esc(room.name)}" autofocus></div></div>${btns}${msg}</form>`;
  }
  return '';
}

// 分類選「＋ New…」：換成輸入框，存的時候後台會順便加進分類表
function onChange(e) {
  const el = e.target;
  if (el.name === 'cat' && el.value === '__new') {
    const inp = document.createElement('input');
    inp.name = 'newcat'; inp.type = 'text'; inp.maxLength = 20; inp.placeholder = 'New category';
    el.replaceWith(inp);
    inp.focus();
  }
}

function readForm(form) {
  const o = {};
  form.querySelectorAll('input[name]').forEach(i => (o[i.name] = i.value));
  return o;
}

function onClick(e) {
  const pb = e.target.closest('[data-pay]');
  if (pb) {
    S.form.pay = pb.dataset.pay;
    pb.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === pb));
    return;
  }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act, room = b.dataset.room;
  if (act !== 'del') S.delAsk = '';
  if (act === 'open') { S.open = S.open === room ? null : room; S.form = null; render(); return; }
  if (act === 'cancel') { S.form = null; render(); return; }
  if (act === 'pay') { S.form = { kind: 'pay', room, pay: 'Transfer' }; render(); return; }
  if (act === 'exp') { S.form = { kind: 'exp', room, pay: 'Transfer', cat: S.data.cats[0] }; render(); return; }
  if (act === 'lease') {
    const info = roomInfo(room);
    S.form = { kind: 'lease', room, lease: { rent: info.seg ? info.seg.rent : '' } };
    render(); return;
  }
  if (act === 'edit') { S.form = { kind: 'lease', room, lease: S.data.leases.find(l => l.id === b.dataset.id) }; render(); return; }
  if (act === 'moveout' || act === 'change' || act === 'rename') { S.form = { kind: act, room }; render(); return; }
  if (act === 'del') {
    const key = b.dataset.key;
    if (S.delAsk !== key) { S.delAsk = key; render(); return; }
    S.delAsk = '';
    const [kind, id] = key.split(':');
    call(kind === 'rec' ? { action: 'rent.delete', id } : { action: 'rent.leaseDelete', id }, true, 'Deleted').catch(err => toast(err.message));
  }
}

async function onSubmit(e) {
  e.preventDefault();
  const form = e.target, f = S.form, v = readForm(form);
  const sel = form.querySelector('select[name="cat"]');
  const m = form.querySelector('[data-msg]');
  const show = t => { m.className = 'msg err'; m.textContent = t; m.hidden = false; };
  let body;
  if (f.kind === 'pay' || f.kind === 'exp') {
    if (!v.date) return show('Pick a date');
    if (!(Number(v.amount) > 0)) return show('Enter an amount');
    if (v.newcat !== undefined && !v.newcat.trim()) return show('Enter the category name');
    body = { action: 'rent.add', type: f.kind === 'pay' ? 'income' : 'expense', room: f.room, date: v.date, amount: Number(v.amount), pay: f.pay, cat: v.newcat !== undefined ? v.newcat.trim() : sel ? sel.value : '', note: v.note };
  } else if (f.kind === 'lease') {
    if (!v.tenant.trim()) return show('Enter the tenant name');
    if (!v.start) return show('Pick the move-in date');
    if (!(Number(v.rent) > 0)) return show('Enter the weekly rent');
    body = { action: 'rent.lease', id: (f.lease && f.lease.id) || '', room: f.room, tenant: v.tenant, start: v.start, end: v.end || '', rent: Number(v.rent), bond: v.bond, paidFrom: v.paidFrom, note: v.note };
  } else if (f.kind === 'moveout') {
    const info = roomInfo(f.room);
    const last = info.cur.segs[info.cur.segs.length - 1];
    if (!v.end) return show('Pick the last day');
    body = { action: 'rent.lease', ...last, room: f.room, end: v.end };
  } else if (f.kind === 'change') {
    const info = roomInfo(f.room);
    const last = info.cur.segs[info.cur.segs.length - 1];
    if (!v.from) return show('Pick a date');
    if (!(Number(v.rent) > 0)) return show('Enter the new rent');
    body = { action: 'rent.change', id: last.id, from: v.from, rent: Number(v.rent) };
  } else if (f.kind === 'rename') {
    body = { action: 'rent.rename', code: f.room, roomName: v.roomName };
  }
  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    await call(body, true, 'Saved');
  } catch (err) {
    btn.disabled = false;
    show(err.message);
  }
}

async function call(body, closeForm, msg) {
  const r = await load(body);
  if (closeForm) { S.form = null; render(); }
  if (msg) toast(msg);
  return r;
}

function toast(t) {
  const el = $('toast');
  if (!el) return;
  el.textContent = t; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 2600);
}

window.Rent = { shown, _calc: { tenancies, payState, vacancies, stayLen, monthStats } };
})();
