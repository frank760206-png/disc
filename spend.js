// ============ 支出：看某個月的材料支出（依日期或依項目） ============
(() => {
const $ = id => document.getElementById(id);
const { pad, todayStr, esc } = U;
const P = { settings: null, month: null, mode: 'date', data: null, seq: 0, bound: false };
const PAYS = ['現金', '刷卡', '轉帳'];

const fmtAmt = n => '$' + Number(n || 0).toLocaleString('zh-TW', { maximumFractionDigits: 2 });
const thisMonth = () => todayStr().slice(0, 7);
const lastDay = k => { const [y, m] = k.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const shiftMonth = (k, n) => { const [y, m] = k.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

async function bind() {
  if (P.bound) return;
  P.bound = true;
  const pref = await chrome.storage.local.get(['spendMode']);
  if (pref.spendMode === 'item' || pref.spendMode === 'cat') P.mode = pref.spendMode;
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

function render() {
  $('spMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === P.mode));
  const items = P.data;
  if (!items) {
    $('spTotal').textContent = '…';
    $('spCount').textContent = '';
    $('spPay').innerHTML = '';
    $('spList').innerHTML = '<p class="hint">讀取中…</p>';
    return;
  }
  const total = items.reduce((a, x) => a + x.amount, 0);
  $('spTotal').textContent = fmtAmt(total);
  $('spCount').textContent = items.length ? `${items.length} 筆` : '';
  const byPay = PAYS.map(p => [p, items.filter(x => x.pay === p).reduce((a, x) => a + x.amount, 0)]).filter(([, v]) => v);
  $('spPay').innerHTML = byPay.map(([p, v]) => `<span class="chip"><i>${p}</i>${fmtAmt(v)}</span>`).join('');
  if (!items.length) {
    $('spList').innerHTML = '<p class="empty">這個月還沒有支出。<br>在「營業額」頁下面的「當日材料支出」新增。</p>';
    return;
  }
  $('spList').innerHTML = P.mode === 'item' ? renderGroups(items, total, x => x.item.trim(), true)
    : P.mode === 'cat' ? renderGroups(items, total, x => x.cat || '未分類', false) : renderByDate(items);
}

// 依日期：新的日子在上面，同一天依新增順序
function renderByDate(items) {
  const days = {};
  items.forEach(x => (days[x.date] = days[x.date] || []).push(x));
  return Object.keys(days).sort().reverse().map(d => {
    const list = days[d], sum = list.reduce((a, x) => a + x.amount, 0);
    return `<section class="spday"><h3><span>${esc(U.fdw(d))}</span><b>${fmtAmt(sum)}</b></h3><ul class="explist">` +
      list.map(x => `<li><span class="n"><i class="st" data-st="${esc(x.store || '')}">${esc(x.store || '共用')}</i>${x.cat ? `<i class="cat">${esc(x.cat)}</i>` : ''}${esc(x.item)}</span><span class="p">${esc(x.pay)}</span>` +
        `<span class="a">${fmtAmt(x.amount)}</span><button type="button" class="del" data-id="${esc(x.id)}" title="刪除這筆" aria-label="刪除 ${esc(x.item)}">×</button></li>`).join('') +
      '</ul></section>';
  }).join('');
}

// 依項目／依分類：同一組的加在一起，花最多的在上面
function renderGroups(items, total, keyOf, showLast) {
  const map = {};
  items.forEach(x => {
    const k = keyOf(x);
    const g = (map[k] = map[k] || { item: k, sum: 0, n: 0, last: '' });
    g.sum += x.amount; g.n += 1; if (x.date > g.last) g.last = x.date;
  });
  const rows = Object.values(map).sort((a, b) => b.sum - a.sum);
  const max = rows[0].sum || 1;
  return '<ul class="spitems">' + rows.map(g =>
    `<li><div class="top"><span class="n">${esc(g.item)}</span><span class="cnt">${g.n} ${showLast ? `次・最近 ${esc(U.fd(g.last, true))}` : '筆'}</span>` +
    `<b>${fmtAmt(g.sum)}</b></div><div class="bar"><i style="width:${Math.max(2, Math.round(g.sum / max * 100))}%"></i></div>` +
    `<div class="pct">${Math.round(g.sum / total * 100)}%</div></li>`).join('') + '</ul>';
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
