// ============ 支出：看某個月的材料支出（依日期或依項目） ============
(() => {
const $ = id => document.getElementById(id);
const { pad, todayStr, esc } = U;
const P = { settings: null, month: null, mode: 'date', store: '', data: null, seq: 0, bound: false };
const PAYS = ['現金', '刷卡', '轉帳'];

const fmtAmt = n => '$' + Number(n || 0).toLocaleString('zh-TW', { maximumFractionDigits: 2 });
const thisMonth = () => todayStr().slice(0, 7);
const lastDay = k => { const [y, m] = k.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const shiftMonth = (k, n) => { const [y, m] = k.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

async function bind() {
  if (P.bound) return;
  P.bound = true;
  const pref = await chrome.storage.local.get(['spendMode', 'spendStore']);
  if (pref.spendMode === 'item' || pref.spendMode === 'cat') P.mode = pref.spendMode;
  P.store = pref.spendStore || '';
  $('spStore').addEventListener('click', e => {
    const b = e.target.closest('button[data-store]');
    if (!b) return;
    P.store = b.dataset.store;
    chrome.storage.local.set({ spendStore: P.store });
    render();
  });
  $('spPrev').onclick = () => go(shiftMonth(P.month, -1));
  $('spNext').onclick = () => go(shiftMonth(P.month, 1));
  $('spThis').onclick = () => go(thisMonth());
  $('spMode').querySelectorAll('button').forEach(b => (b.onclick = () => {
    P.mode = b.dataset.mode;
    chrome.storage.local.set({ spendMode: P.mode });
    render();
  }));
  $('spList').addEventListener('click', e => {
    const b = e.target.closest('button[data-id]');
    if (b) del(b.dataset.id, b);
  });
}

// 每次切到這頁都重新讀，才會看到剛在營業額頁新增的支出
async function shown(settings) {
  P.settings = settings;
  await bind();
  go(P.month || thisMonth());
}

async function go(k) {
  P.month = k;
  const [y, m] = k.split('-');
  $('spRange').textContent = `${y} 年 ${Number(m)} 月`;
  $('spThis').hidden = k === thisMonth();
  $('spNext').disabled = k >= thisMonth();
  P.data = null;
  render();
  const seq = ++P.seq;
  msg();
  try {
    const r = await Api.call({ action: 'expense.range', from: `${k}-01`, to: `${k}-${pad(lastDay(k))}` }, P.settings);
    if (seq !== P.seq) return;
    if (!r.ok) throw new Error(r.error || '讀取失敗');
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
  const m = $('spMsg');
  if (!text) { m.hidden = true; return; }
  m.className = 'msg ' + type; m.textContent = text; m.hidden = false;
}

const stores = () => (U.prefs.stores && U.prefs.stores.length ? U.prefs.stores : ['MC', 'QV']);
const SHARED = '_';

function render() {
  const opts = [['', '全部'], ...stores().map(c => [c, c]), [SHARED, '共用']];
  if (!opts.some(o => o[0] === P.store)) P.store = '';
  $('spStore').innerHTML = opts.map(([v, t]) => `<button type="button" data-store="${esc(v)}" class="${v === P.store ? 'on' : ''}">${esc(t)}</button>`).join('');
  $('spMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === P.mode));
  if (!P.data) {
    $('spTotal').textContent = '…';
    $('spCount').textContent = '';
    $('spPay').innerHTML = '';
    $('spList').innerHTML = '<p class="hint">讀取中…</p>';
    return;
  }
  const items = !P.store ? P.data : P.data.filter(x => (x.store || SHARED) === P.store);
  const total = items.reduce((a, x) => a + x.amount, 0);
  $('spTotal').textContent = fmtAmt(total);
  $('spCount').textContent = items.length ? `${items.length} 筆` : '';
  const byPay = PAYS.map(p => [p, items.filter(x => x.pay === p).reduce((a, x) => a + x.amount, 0)]).filter(([, v]) => v);
  $('spPay').innerHTML = byPay.map(([p, v]) => `<span class="chip"><i>${p}</i>${fmtAmt(v)}</span>`).join('');
  if (!items.length) {
    $('spList').innerHTML = P.data.length ? '<p class="empty">這間店這個月沒有支出。</p>' : '<p class="empty">這個月還沒有支出。<br>在「營業額」頁下面的「支出」新增。</p>';
    return;
  }
  $('spList').innerHTML = P.mode === 'item' ? renderGroups(items, total, x => x.item.trim(), '項目', true)
    : P.mode === 'cat' ? renderGroups(items, total, x => x.cat || '未分類', '分類', false) : renderByDate(items);
}

const storeTag = c => `<i class="st" data-st="${esc(c || '')}">${esc(c || '共用')}</i>`;

// 依日期：新的日子在上面；日期格合併，下面寫當天小計
function renderByDate(items) {
  const days = {};
  items.forEach(x => (days[x.date] = days[x.date] || []).push(x));
  const rows = Object.keys(days).sort().reverse().map(d => {
    const list = days[d], sum = list.reduce((a, x) => a + x.amount, 0);
    return list.map((x, i) => `<tr${i === 0 ? ' class="dstart"' : ''}>` +
      (i === 0 ? `<td class="dt" rowspan="${list.length}">${esc(U.fd(d, true))}<small>${esc(U.wd(d))}・${fmtAmt(sum)}</small></td>` : '') +
      (P.store ? '' : `<td>${storeTag(x.store)}</td>`) + `<td class="mut">${esc(x.cat || '')}</td><td class="wrap">${esc(x.item)}</td><td class="mut">${esc(x.pay)}</td>` +
      `<td class="num">${fmtAmt(x.amount)}</td><td class="x"><button type="button" class="del" data-id="${esc(x.id)}" title="刪除這筆" aria-label="刪除 ${esc(x.item)}">×</button></td></tr>`).join('');
  }).join('');
  return `<div class="tscroll"><table class="dtable"><thead><tr><th>日期</th>${P.store ? '' : '<th>店</th>'}<th>分類</th><th>項目</th><th>付款</th><th class="num">金額</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// 依項目／依分類：同一組的加在一起，花最多的在上面
function renderGroups(items, total, keyOf, label, showLast) {
  const map = {};
  items.forEach(x => {
    const k = keyOf(x);
    const g = (map[k] = map[k] || { item: k, sum: 0, n: 0, last: '' });
    g.sum += x.amount; g.n += 1; if (x.date > g.last) g.last = x.date;
  });
  const rows = Object.values(map).sort((a, b) => b.sum - a.sum);
  return `<div class="tscroll"><table class="dtable"><thead><tr><th>${label}</th><th class="num">筆數</th>${showLast ? '<th>最近</th>' : ''}<th class="num">金額</th><th class="num">占比</th></tr></thead><tbody>` +
    rows.map(g => `<tr><td class="wrap">${esc(g.item)}</td><td class="num mut">${g.n}</td>${showLast ? `<td class="mut">${esc(U.fd(g.last, true))}</td>` : ''}` +
      `<td class="num">${fmtAmt(g.sum)}</td><td class="num mut">${Math.round(g.sum / total * 100)}%</td></tr>`).join('') +
    `</tbody><tfoot><tr><td>合計</td><td class="num">${items.length}</td>${showLast ? '<td></td>' : ''}<td class="num">${fmtAmt(total)}</td><td class="num">100%</td></tr></tfoot></table></div>`;
}

// 刪除要按兩次
async function del(id, btn) {
  if (!btn.classList.contains('confirm')) {
    $('spList').querySelectorAll('.del.confirm').forEach(b => { b.classList.remove('confirm'); b.textContent = '×'; });
    btn.classList.add('confirm'); btn.textContent = '確定刪除？';
    return;
  }
  btn.disabled = true;
  try {
    const r = await Api.call({ action: 'expense.delete', id }, P.settings);
    if (!r.ok) throw new Error(r.error || '刪除失敗');
    P.data = P.data.filter(x => x.id !== id);
    render();
    msg('ok', '已刪除');
  } catch (e) {
    btn.disabled = false;
    msg('err', e.message);
  }
}

window.Spend = { shown };
})();
