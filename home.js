// ============ Home：營業額長條圖、支出圓餅圖（可加上薪資） ============
(() => {
const $ = id => document.getElementById(id);
const { pad, todayStr, esc, money } = U;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// 圓餅圖的顏色（依序給分類）
const PIE = ['#0f766e', '#7c3aed', '#c2410c', '#0369a1', '#be123c', '#4d7c0f', '#a16207', '#4338ca', '#0e7490', '#9d174d'];
const WAGE_COLOR = '#64748b';
const H = { settings: null, month: null, store: '', wage: false, barMode: 'side', data: null, seq: 0, bound: false };

const thisMonth = () => todayStr().slice(0, 7);
const lastDay = k => { const [y, m] = k.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const shiftMonth = (k, n) => { const [y, m] = k.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const stores = () => (U.prefs.stores && U.prefs.stores.length ? U.prefs.stores : ['MC', 'QV']);
const num = v => (v === '' || v == null || isNaN(Number(v)) ? 0 : Number(v));
const income = r => num(r.card) + num(r.cash) + num(r.panda);
const amt = n => '$' + Math.round(n).toLocaleString('en-AU');
const short = n => (n >= 1000 ? (Math.round(n / 100) / 10) + 'k' : String(Math.round(n)));

async function bind() {
  if (H.bound) return;
  H.bound = true;
  const pref = await chrome.storage.local.get(['homeStore', 'homeWage', 'homeBarMode']);
  H.store = pref.homeStore || '';
  H.wage = !!pref.homeWage;
  H.barMode = pref.homeBarMode === 'stack' ? 'stack' : 'side';
  $('hBarMode').addEventListener('click', e => {
    const b = e.target.closest('button[data-mode]');
    if (!b) return;
    H.barMode = b.dataset.mode;
    chrome.storage.local.set({ homeBarMode: H.barMode });
    render();
  });
  $('hPrev').onclick = () => go(shiftMonth(H.month, -1));
  $('hNext').onclick = () => go(shiftMonth(H.month, 1));
  $('hThis').onclick = () => go(thisMonth());
  $('hStore').addEventListener('click', e => {
    const b = e.target.closest('button[data-store]');
    if (!b) return;
    H.store = b.dataset.store;
    chrome.storage.local.set({ homeStore: H.store });
    render();
  });
  $('hWage').addEventListener('change', () => {
    H.wage = $('hWage').checked;
    chrome.storage.local.set({ homeWage: H.wage });
    render();
  });
  // 點長條圖的某一天＝跳到營業額頁那天
  $('hBars').addEventListener('click', e => {
    const g = e.target.closest('[data-day]');
    if (g && typeof App !== 'undefined' && Rev.goto) { Rev.goto(g.dataset.day, g.dataset.store); App.showTab('rev'); }
  });
}

async function shown(settings) {
  H.settings = settings;
  await bind();
  go(H.month || thisMonth());
}

async function go(k) {
  H.month = k;
  const [y, m] = k.split('-').map(Number);
  $('hRange').textContent = `${MON[m - 1]} ${y}`;
  $('hThis').hidden = k === thisMonth();
  $('hNext').disabled = k >= thisMonth();
  H.data = null;
  render();
  const seq = ++H.seq;
  const from = `${k}-01`, to = `${k}-${pad(lastDay(k))}`;
  try {
    const [revs, exp, pay] = await Promise.all([
      Promise.all(stores().map(c => Api.call({ action: 'revenue.range', from, to, store: c }, H.settings))),
      Api.call({ action: 'expense.range', from, to }, H.settings),
      Api.call({ action: 'pay.range', from, to }, H.settings)
    ]);
    if (seq !== H.seq) return;
    const bad = [...revs, exp, pay].find(r => !r.ok);
    if (bad) throw new Error(bad.error || 'Load failed');
    const rev = {};
    stores().forEach((c, i) => (rev[c] = revs[i].days || {}));
    H.data = { rev, exp: exp.items || [], pay: pay.items || [] };
    msg();
  } catch (e) {
    if (seq !== H.seq) return;
    H.data = { rev: {}, exp: [], pay: [] };
    msg('err', e.message);
  }
  render();
}

function msg(type, text) {
  const m = $('hMsg');
  if (!text) { m.hidden = true; return; }
  m.className = 'msg ' + type; m.textContent = text; m.hidden = false;
}

function render() {
  $('hStore').innerHTML = [['', 'All'], ...stores().map(c => [c, c])].map(([v, t]) =>
    `<button type="button" data-store="${esc(v)}" class="${v === H.store ? 'on' : ''}">${esc(t)}</button>`).join('');
  $('hWage').checked = H.wage;
  $('hBarMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === H.barMode));
  if (!H.data) {
    ['hRev', 'hExp', 'hNet'].forEach(id => ($(id).textContent = '…'));
    $('hBars').innerHTML = '<p class="hint">Loading…</p>';
    $('hPie').innerHTML = '';
    $('hLegend').innerHTML = '';
    return;
  }
  const shown = H.store ? [H.store] : stores();
  renderBars(shown);
  renderPie(shown);
}

// ---------- 營業額長條圖：Compare＝MC、QV 並排；Total＝疊在一起看合計 ----------
function renderBars(shown) {
  const k = H.month, n = lastDay(k), today = todayStr();
  const days = Array.from({ length: n }, (_, i) => `${k}-${pad(i + 1)}`);
  const val = (c, d) => (H.data.rev[c] && H.data.rev[c][d] ? income(H.data.rev[c][d]) : 0);
  const totals = days.map(d => shown.reduce((a, c) => a + val(c, d), 0));
  const sum = totals.reduce((a, v) => a + v, 0);
  const filled = totals.filter(v => v > 0).length;
  $('hRev').textContent = amt(sum);
  $('hRevSub').textContent = filled ? `Avg ${amt(sum / filled)} · ${filled} days` : 'No data';
  H.revSum = sum;

  const side = H.barMode === 'side' && shown.length > 1;
  const W = 640, Hh = 220, L = 36, R = 6, T = 14, B = 22;
  const max = Math.max(100, ...(side ? days.flatMap(d => shown.map(c => val(c, d))) : totals));
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const y = v => T + (Hh - T - B) * (1 - v / top);
  const bw = (W - L - R) / n;
  let svg = `<svg viewBox="0 0 ${W} ${Hh}" class="hchart" role="img" aria-label="Daily revenue">`;
  for (let v = 0; v <= top + 0.1; v += step) {
    svg += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 4}" y="${y(v) + 3}" class="ax" text-anchor="end">${short(v)}</text>`;
  }
  days.forEach((d, i) => {
    const tip = [`${U.fdw(d)}: ${amt(totals[i])}`].concat(shown.length > 1 ? shown.map(c => `${c} ${amt(val(c, d))}`) : []).join('\n');
    svg += `<g data-day="${d}" data-store="${esc(H.store || shown[0])}" class="bar${d > today ? ' future' : ''}"><title>${esc(tip)}</title>`;
    svg += `<rect x="${L + i * bw}" y="${T}" width="${bw}" height="${Hh - T - B}" class="hit"/>`;
    if (side) {
      const x0 = L + i * bw + bw * 0.1, sub = bw * 0.8 / shown.length;
      shown.forEach((c, j) => {
        const v = val(c, d);
        if (v) svg += `<rect x="${x0 + j * sub + 0.4}" y="${y(v)}" width="${Math.max(1, sub - 0.8)}" height="${Math.max(0.5, y(0) - y(v))}" rx="1" style="fill:${U.storeColor(c)}"/>`;
      });
    } else {
      const x = L + i * bw + bw * 0.15, w = bw * 0.7;
      let base = 0;
      shown.forEach(c => {
        const v = val(c, d);
        if (!v) return;
        svg += `<rect x="${x}" y="${y(base + v)}" width="${w}" height="${Math.max(0.5, y(base) - y(base + v))}" rx="1.5" style="fill:${U.storeColor(c)}"/>`;
        base += v;
      });
    }
    svg += '</g>';
    const dn = i + 1;
    if (dn === 1 || dn % 5 === 0 || dn === n) svg += `<text x="${L + i * bw + bw / 2}" y="${Hh - 6}" class="ax" text-anchor="middle">${dn}</text>`;
  });
  svg += '</svg>';
  const legend = shown.length > 1 ? `<div class="hkey">${shown.map(c => `<span><i style="background:${U.storeColor(c)}"></i>${esc(c)}</span>`).join('')}</div>` : '';
  $('hBars').innerHTML = svg + legend;
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

// ---------- 支出圓餅圖：依分類；勾選後加上薪資 ----------
function renderPie(shown) {
  const inStore = x => (H.store ? (x.store || '') === H.store : true);
  const exp = H.data.exp.filter(inStore);
  const groups = {};
  exp.forEach(x => { const c = x.cat || '—'; groups[c] = (groups[c] || 0) + x.amount; });
  const slices = Object.entries(groups).sort((a, b) => b[1] - a[1]).map(([name, v], i) => ({ name, v, color: PIE[i % PIE.length] }));
  const wage = H.data.pay.filter(x => shown.includes(x.store)).reduce((a, x) => a + x.amount, 0);
  if (H.wage && wage) slices.push({ name: 'Wage', v: wage, color: WAGE_COLOR });
  const total = slices.reduce((a, s) => a + s.v, 0);
  const expSum = exp.reduce((a, x) => a + x.amount, 0);
  $('hExpLabel').textContent = H.wage ? 'Expense + Wage' : 'Expense';
  $('hExp').textContent = amt(H.wage ? expSum + wage : expSum);
  $('hExpSub').textContent = H.wage ? `Expense ${amt(expSum)} · Wage ${amt(wage)}` : `${exp.length} items`;
  // 淨值一律扣掉薪資（勾選只影響圓餅圖和 Expense 小卡）
  const net = (H.revSum || 0) - expSum - wage;
  $('hNet').textContent = (net < 0 ? '−' : '') + amt(Math.abs(net));
  $('hNet').classList.toggle('neg', net < 0);
  $('hNetSub').textContent = 'Revenue − expense − wage';

  if (!total) {
    $('hPie').innerHTML = '<p class="empty">No expense this month.</p>';
    $('hLegend').innerHTML = '';
    return;
  }
  const R = 80, C = 90;
  let a0 = -Math.PI / 2, svg = `<svg viewBox="0 0 180 180" class="hpie" role="img" aria-label="Expense by category">`;
  slices.forEach(s => {
    const a1 = a0 + (s.v / total) * Math.PI * 2;
    const tip = `<title>${esc(s.name)}: ${amt(s.v)} (${Math.round(s.v / total * 100)}%)</title>`;
    if (slices.length === 1) svg += `<circle cx="${C}" cy="${C}" r="${R}" style="fill:${s.color}">${tip}</circle>`;
    else {
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = a => `${(C + R * Math.cos(a)).toFixed(2)} ${(C + R * Math.sin(a)).toFixed(2)}`;
      svg += `<path d="M${C} ${C} L${p(a0)} A${R} ${R} 0 ${large} 1 ${p(a1)} Z" style="fill:${s.color}">${tip}</path>`;
    }
    a0 = a1;
  });
  svg += `<circle cx="${C}" cy="${C}" r="${R * 0.55}" class="hole"/><text x="${C}" y="${C - 2}" text-anchor="middle" class="pt">${amt(total)}</text><text x="${C}" y="${C + 14}" text-anchor="middle" class="ps">${H.wage ? 'incl. wage' : 'expense'}</text></svg>`;
  $('hPie').innerHTML = svg;
  $('hLegend').innerHTML = slices.map(s => `<li><i style="background:${s.color}"></i><span class="n">${esc(s.name)}</span><span class="v">${amt(s.v)}</span><span class="p">${Math.round(s.v / total * 100)}%</span></li>`).join('');
}

window.Home = { shown };
})();
