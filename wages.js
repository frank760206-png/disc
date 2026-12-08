// ============ 薪資：看某個月發了多少（依日期或依員工） ============
(() => {
const $ = id => document.getElementById(id);
const { pad, todayStr, esc } = U;
const P = { settings: null, month: null, mode: 'date', store: '', data: null, seq: 0, bound: false };

const fmtAmt = n => '$' + Number(n || 0).toLocaleString('zh-TW', { maximumFractionDigits: 2 });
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
  $('wgRange').textContent = `${y} 年 ${Number(m)} 月`;
  $('wgThis').hidden = k === thisMonth();
  $('wgNext').disabled = k >= thisMonth();
  P.data = null;
  render();
  const seq = ++P.seq;
  msg();
  try {
    const r = await Api.call({ action: 'pay.range', from: `${k}-01`, to: `${k}-${pad(lastDay(k))}` }, P.settings);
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
  const m = $('wgMsg');
  if (!text) { m.hidden = true; return; }
  m.className = 'msg ' + type; m.textContent = text; m.hidden = false;
}

const storeTag = c => `<i class="st" data-st="${esc(c)}">${esc(c)}</i>`;

function render() {
  if (!stores().includes(P.store)) P.store = '';
  $('wgStore').innerHTML = [['', '全部'], ...stores().map(c => [c, c])].map(([v, t]) =>
    `<button type="button" data-store="${esc(v)}" class="${v === P.store ? 'on' : ''}">${esc(t)}</button>`).join('');
  $('wgMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === P.mode));
  if (!P.data) {
    $('wgTotal').textContent = '…';
    $('wgCount').textContent = '';
    $('wgPay').innerHTML = '';
    $('wgList').innerHTML = '<p class="hint">讀取中…</p>';
    return;
  }
  const items = P.store ? P.data.filter(x => x.store === P.store) : P.data;
  const total = items.reduce((a, x) => a + x.amount, 0);
  $('wgTotal').textContent = fmtAmt(total);
  const people = new Set(items.map(x => x.staff)).size;
  $('wgCount').textContent = people ? `${people} 人` : '';
  const by = U.PAY_METHODS.map(m => [m, items.filter(x => x.method === m).reduce((a, x) => a + x.amount, 0)]).filter(([, v]) => v);
  $('wgPay').innerHTML = by.map(([m, v]) => `<span class="chip"><i>${m}</i>${fmtAmt(v)}</span>`).join('');
  if (!items.length) {
    $('wgList').innerHTML = '<p class="empty">這個月還沒有薪資紀錄。<br>在「營業額」頁的「薪資」新增。</p>';
    return;
  }
  $('wgList').innerHTML = P.mode === 'staff' ? renderByStaff(items, total) : renderByDate(items);
}

// 依日期：新的日子在上面，同一天同一間店同一個人合成一列
function renderByDate(items) {
  const days = {};
  items.forEach(x => (days[x.date] = days[x.date] || []).push(x));
  return Object.keys(days).sort().reverse().map(d => {
    const list = days[d], sum = list.reduce((a, x) => a + x.amount, 0);
    const groups = U.groupPay(list, x => x.store + '|' + x.staff);
    return `<section class="spday"><h3><span>${esc(U.fdw(d))}</span><b>${fmtAmt(sum)}</b></h3><ul class="explist paylist">` +
      groups.map(g => `<li><span class="n">${storeTag(g.store)}${esc(g.staff)}${U.payParts(g)}${g.notes.length ? `<small>${esc(g.notes.join('・'))}</small>` : ''}</span>` +
        `<span class="a">${fmtAmt(g.total)}</span><button type="button" class="del" data-id="${esc(g.ids.join(','))}" title="刪除" aria-label="刪除 ${esc(g.staff)}">×</button></li>`).join('') +
      '</ul></section>';
  }).join('');
}

// 依員工：這個月每個人領了多少，領最多的在上面
function renderByStaff(items, total) {
  const groups = U.groupPay(items).sort((a, b) => b.total - a.total);
  const days = {};
  items.forEach(x => (days[x.staff] = days[x.staff] || new Set()).add(x.date));
  const max = groups[0].total || 1;
  return '<ul class="spitems">' + groups.map(g =>
    `<li><div class="top"><span class="n">${esc(g.staff)}</span><span class="cnt">${days[g.staff].size} 天</span><b>${fmtAmt(g.total)}</b></div>` +
    `<div class="bar"><i style="width:${Math.max(2, Math.round(g.total / max * 100))}%"></i></div>` +
    `<div class="pct">${Math.round(g.total / total * 100)}%</div><div class="pmix">${U.payParts(g)}</div></li>`).join('') + '</ul>';
}

// 刪除要按兩次
async function del(id, btn) {
  if (!btn.classList.contains('confirm')) {
    $('wgList').querySelectorAll('.del.confirm').forEach(b => { b.classList.remove('confirm'); b.textContent = '×'; });
    btn.classList.add('confirm'); btn.textContent = '確定刪除？';
    return;
  }
  btn.disabled = true;
  const ids = id.split(',');
  try {
    const r = await Api.call({ action: 'pay.delete', ids }, P.settings);
    if (!r.ok) throw new Error(r.error || '刪除失敗');
    P.data = P.data.filter(x => !ids.includes(x.id));
    render();
    msg('ok', '已刪除');
  } catch (e) {
    btn.disabled = false;
    msg('err', e.message);
  }
}

window.Wages = { shown };
})();
