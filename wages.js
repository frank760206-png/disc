// ============ 薪資：看某個月發了多少（依日期或依員工） ============
(() => {
const $ = id => document.getElementById(id);
const { pad, todayStr, esc } = U;
const P = { settings: null, month: null, mode: 'date', store: '', data: null, seq: 0, bound: false };

const fmtAmt = n => '$' + Number(n || 0).toLocaleString('en-AU', { maximumFractionDigits: 2 });
const thisMonth = () => todayStr().slice(0, 7);
const lastDay = k => { const [y, m] = k.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const shiftMonth = (k, n) => { const [y, m] = k.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const stores = () => (U.prefs.stores && U.prefs.stores.length ? U.prefs.stores : ['MC', 'QV']);

async function bind() {
  if (P.bound) return;
  P.bound = true;
  const pref = await chrome.storage.local.get(['wagesMode', 'wagesStore']);
  if (pref.wagesMode === 'staff') P.mode = 'staff';
  P.store = pref.wagesStore || '';
  $('wgPrev').onclick = () => go(shiftMonth(P.month, -1));
  $('wgNext').onclick = () => go(shiftMonth(P.month, 1));
  $('wgThis').onclick = () => go(thisMonth());
  $('wgMode').querySelectorAll('button').forEach(b => (b.onclick = () => {
    P.mode = b.dataset.mode;
    chrome.storage.local.set({ wagesMode: P.mode });
    render();
  }));
  $('wgStore').addEventListener('click', e => {
    const b = e.target.closest('button[data-store]');
    if (!b) return;
    P.store = b.dataset.store;
    chrome.storage.local.set({ wagesStore: P.store });
    render();
  });
  $('wgList').addEventListener('click', e => {
    const b = e.target.closest('button[data-id]');
    if (b) del(b.dataset.id, b);
  });
}

// 每次切到這頁都重新讀，才會看到剛在營業額頁新增的薪資
async function shown(settings) {
  P.settings = settings;
  await bind();
  go(P.month || thisMonth());
}

async function go(k) {
  P.month = k;
  const [y, m] = k.split('-');
  $('wgRange').textContent = `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]} ${y}`;
  $('wgThis').hidden = k === thisMonth();
  $('wgNext').disabled = k >= thisMonth();
  P.data = null;
  render();
  const seq = ++P.seq;
  msg();
  try {
    const r = await Api.call({ action: 'pay.range', from: `${k}-01`, to: `${k}-${pad(lastDay(k))}` }, P.settings);
    if (seq !== P.seq) return;
    if (!r.ok) throw new Error(r.error || 'Load failed');
    P.data = r.items || [];
    render();
  } catch (e) {
    if (seq !== P.seq) return;
    P.data = [];
    render();
    msg('err', e.message);
  }
}

function msg(type, text) {
  const m = $('wgMsg');
  if (!text) { m.hidden = true; return; }
  m.className = 'msg ' + type; m.textContent = text; m.hidden = false;
}

const storeTag = c => `<i class="st" data-st="${esc(c)}">${esc(c)}</i>`;
// 日期格：12/8（二），下面一行寫當天小計
const dateCell = (d, n, sum) => `<td class="dt" rowspan="${n}">${esc(U.fdw(d))}<small>${fmtAmt(sum)}</small></td>`;
const noteOf = g => (g.notes.length ? `<small class="note">${esc(g.notes.join('・'))}</small>` : '');

function render() {
  if (!stores().includes(P.store)) P.store = '';
  $('wgStore').innerHTML = [['', 'All'], ...stores().map(c => [c, c])].map(([v, t]) =>
    `<button type="button" data-store="${esc(v)}" class="${v === P.store ? 'on' : ''}">${esc(t)}</button>`).join('');
  $('wgMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === P.mode));
  if (!P.data) {
    $('wgTotal').textContent = '…';
    $('wgCount').textContent = '';
    $('wgPay').innerHTML = '';
    $('wgList').innerHTML = '<p class="hint">Loading…</p>';
    return;
  }
  const items = P.store ? P.data.filter(x => x.store === P.store) : P.data;
  const total = items.reduce((a, x) => a + x.amount, 0);
  $('wgTotal').textContent = fmtAmt(total);
  const people = new Set(items.map(x => x.staff)).size;
  $('wgCount').textContent = people ? `${people} staff` : '';
  const by = U.PAY_METHODS.map(m => [m, items.filter(x => x.method === m).reduce((a, x) => a + x.amount, 0)]).filter(([, v]) => v);
  $('wgPay').innerHTML = by.map(([m, v]) => `<span class="chip"><i>${m}</i>${fmtAmt(v)}</span>`).join('');
  if (!items.length) {
    $('wgList').innerHTML = '<p class="empty">No wage this month.<br>Add it on the Revenue tab.</p>';
    return;
  }
  $('wgList').innerHTML = P.mode === 'staff' ? renderByStaff(items, total) : renderByDate(items);
}

// 四種方式都列出來，空的顯示「—」，才看得出哪裡沒填
const usedMethods = () => U.PAY_METHODS;
// 各方式的金額不加 $（欄名已經寫了），合計才加
const cell = v => (v ? Number(v).toLocaleString('en-AU', { maximumFractionDigits: 2 }) : '<span class="mut">–</span>');

// 依日期：新的日子在上面，同一天同一間店同一個人合成一列；日期格合併，下面寫當天小計
function renderByDate(items) {
  const ms = usedMethods(items);
  const days = {};
  items.forEach(x => (days[x.date] = days[x.date] || []).push(x));
  const rows = Object.keys(days).sort().reverse().map(d => {
    const list = days[d], sum = list.reduce((a, x) => a + x.amount, 0);
    const groups = U.groupPay(list, x => x.store + '|' + x.staff);
    return groups.map((g, i) => `<tr${i === 0 ? ' class="dstart"' : ''}>` +
      (i === 0 ? dateCell(d, groups.length, sum) : '') +
      `<td>${storeTag(g.store)}</td><td class="nm">${esc(g.staff)}${noteOf(g)}</td>` + ms.map(m => `<td class="num">${cell(g.by[m])}</td>`).join('') +
      `<td class="num b">${fmtAmt(g.total)}</td>` +
      `<td class="x"><button type="button" class="del" data-id="${esc(g.ids.join(','))}" title="Delete" aria-label="Delete ${esc(g.staff)}">×</button></td></tr>`).join('');
  }).join('');
  return `<div class="tscroll"><table class="dtable"><thead><tr><th>Date</th><th>Store</th><th>Staff</th>${ms.map(m => `<th class="num">${m}</th>`).join('')}<th class="num">Total</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// 依員工：這個月每個人領了多少，領最多的在上面
function renderByStaff(items, total) {
  const ms = usedMethods(items);
  const groups = U.groupPay(items).sort((a, b) => b.total - a.total);
  const sum = m => items.filter(x => x.method === m).reduce((a, x) => a + x.amount, 0);
  return `<div class="tscroll"><table class="dtable"><thead><tr><th>Staff</th><th class="num">Days</th>${ms.map(m => `<th class="num">${m}</th>`).join('')}<th class="num">Total</th><th class="num">%</th></tr></thead><tbody>` +
    groups.map(g => `<tr><td class="nm">${esc(g.staff)}</td><td class="num mut">${g.dates.size}</td>` + ms.map(m => `<td class="num">${cell(g.by[m])}</td>`).join('') +
      `<td class="num b">${fmtAmt(g.total)}</td><td class="num mut">${Math.round(g.total / total * 100)}%</td></tr>`).join('') +
    `</tbody><tfoot><tr><td>Total</td><td></td>${ms.map(m => `<td class="num">${fmtAmt(sum(m))}</td>`).join('')}<td class="num">${fmtAmt(total)}</td><td class="num">100%</td></tr></tfoot></table></div>`;
}

// 刪除要按兩次
async function del(id, btn) {
  if (!btn.classList.contains('confirm')) {
    $('wgList').querySelectorAll('.del.confirm').forEach(b => { b.classList.remove('confirm'); b.textContent = '×'; });
    btn.classList.add('confirm'); btn.textContent = 'Delete?';
    return;
  }
  btn.disabled = true;
  const ids = id.split(',');
  try {
    const r = await Api.call({ action: 'pay.delete', ids }, P.settings);
    if (!r.ok) throw new Error(r.error || 'Delete failed');
    P.data = P.data.filter(x => !ids.includes(x.id));
    render();
    msg('ok', 'Deleted');
  } catch (e) {
    btn.disabled = false;
    msg('err', e.message);
  }
}

window.Wages = { shown };
})();
