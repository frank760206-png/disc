// ============ 支出頁：超市快選，一張收據一次送出 ============
// 上方選一次日期、店別、店家；點品項按鈕加一行（同一品項再點就數量 +1）；最後一次送出。
// 品項清單在試算表「品項」分頁；單價優先用同一品項上次記錄的單價，沒有才用預設單價。
(() => {
const $ = id => document.getElementById(id);
const { todayStr, esc } = U;
const R = { settings: null, items: [], cats: [], shops: ['Coles', 'Woolworths'], lines: [], date: '', store: '', shop: '', pay: '刷卡', bound: false, loaded: false, seq: 0 };
let uid = 0;

const stores = () => (U.prefs.stores && U.prefs.stores.length ? U.prefs.stores : ['MC', 'QV']);
const fmtAmt = n => '$' + Number(n || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = n => Math.round(n * 100) / 100;
const lineAmt = l => (l.price === '' || !(l.qty > 0) ? 0 : round2(Number(l.price) * l.qty));
const defPrice = it => (it && it.last !== undefined && it.last !== '' ? it.last : it && it.price !== '' ? it.price : '');

async function bind() {
  if (R.bound) return;
  R.bound = true;
  const v = await chrome.storage.local.get(['rcStore', 'rcShop', 'rcPay', 'rcDraft']);
  R.store = stores().includes(v.rcStore) ? v.rcStore : stores()[0];
  R.shop = v.rcShop || R.shops[0];
  R.pay = v.rcPay || '刷卡';
  // 沒送出的收據留著，切頁回來還在
  if (v.rcDraft && Array.isArray(v.rcDraft.lines)) {
    R.lines = v.rcDraft.lines.map(l => ({ ...l, key: ++uid }));
    if (v.rcDraft.date) R.date = v.rcDraft.date;
  }
  R.date = R.date || todayStr();
  $('rcDate').value = R.date;
  $('rcPay').value = R.pay;

  $('rcDate').addEventListener('change', () => { R.date = $('rcDate').value; saveDraft(); });
  $('rcPay').addEventListener('change', () => { R.pay = $('rcPay').value; chrome.storage.local.set({ rcPay: R.pay }); });
  $('rcStore').addEventListener('click', e => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    R.store = b.dataset.v; chrome.storage.local.set({ rcStore: R.store }); renderMeta();
  });
  $('rcShop').addEventListener('click', e => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    R.shop = b.dataset.v; chrome.storage.local.set({ rcShop: R.shop }); renderMeta();
  });
  $('rcQuick').addEventListener('click', e => {
    const b = e.target.closest('button[data-item]');
    if (b) addItem(b.dataset.item);
  });
  // 每一行：改單價、數量、備註，按 −／＋，刪除
  $('rcLines').addEventListener('input', e => {
    const row = e.target.closest('[data-key]');
    if (!row) return;
    const l = R.lines.find(x => x.key === Number(row.dataset.key));
    const f = e.target.dataset.f;
    if (!l || !f) return;
    if (f === 'price') l.price = e.target.value === '' ? '' : Number(e.target.value);
    else if (f === 'qty') l.qty = e.target.value === '' ? 0 : Number(e.target.value);
    else if (f === 'note') l.note = e.target.value;
    row.querySelector('.ramt').textContent = fmtAmt(lineAmt(l));
    renderTotal();
    saveDraft();
  });
  $('rcLines').addEventListener('click', e => {
    const b = e.target.closest('button[data-a]');
    if (!b) return;
    const row = b.closest('[data-key]');
    const l = R.lines.find(x => x.key === Number(row.dataset.key));
    if (!l) return;
    if (b.dataset.a === 'del') R.lines = R.lines.filter(x => x !== l);
    else if (b.dataset.a === 'inc') l.qty = round2((Number(l.qty) || 0) + 1);
    else if (b.dataset.a === 'dec') l.qty = Math.max(1, round2((Number(l.qty) || 1) - 1));
    renderLines();
    saveDraft();
  });
  $('rcAddLine').onclick = addManual;
  $('rcNewItem').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addManual(); } });
  $('rcSubmit').onclick = submit;
  renderMeta();
  renderLines();
}

async function shown(settings) {
  R.settings = settings;
  await bind();
  load();
}

// 讀品項清單（每次進這頁都讀，在試算表改過品項就會更新）
async function load() {
  const seq = ++R.seq;
  try {
    const r = await Api.call({ action: 'item.list' }, R.settings);
    if (seq !== R.seq) return;
    if (!r.ok) throw new Error(r.error || 'Load failed');
    R.items = r.items || [];
    R.cats = r.cats || [];
    if (r.shops && r.shops.length) R.shops = r.shops;
    if (!R.shops.includes(R.shop)) R.shop = R.shops[0];
    R.loaded = true;
    renderMeta();
    renderQuick();
    renderCats();
  } catch (e) {
    if (seq !== R.seq) return;
    $('rcQuick').innerHTML = `<span class="hint">Could not load items: ${esc(e.message)}</span>`;
  }
}

function renderMeta() {
  if (!stores().includes(R.store)) R.store = stores()[0];
  const seg = (list, cur) => list.map(v => `<button type="button" data-v="${esc(v)}" class="${v === cur ? 'on' : ''}">${esc(v)}</button>`).join('');
  $('rcStore').innerHTML = seg(stores(), R.store);
  $('rcShop').innerHTML = seg(R.shops, R.shop);
  document.getElementById('rcpt').dataset.store = R.store;
}

function renderQuick() {
  if (!R.items.length) {
    $('rcQuick').innerHTML = '<span class="hint">No items yet. Add them in the 品項 sheet.</span>';
    return;
  }
  const on = new Map(R.lines.map(l => [l.item, l.qty]));
  $('rcQuick').innerHTML = R.items.map(it => {
    const p = defPrice(it);
    const q = on.get(it.name);
    return `<button type="button" data-item="${esc(it.name)}" class="qk${q ? ' in' : ''}" title="${esc(it.cat || '')}${p !== '' ? ' · ' + fmtAmt(p) : ''}">` +
      `<span class="qn">${esc(it.name)}</span>${p !== '' ? `<span class="qp">${fmtAmt(p)}</span>` : ''}${q ? `<i class="qq">×${q}</i>` : ''}</button>`;
  }).join('');
}

function renderCats() {
  const cur = $('rcNewCat').value;
  $('rcNewCat').innerHTML = R.cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  if (cur && R.cats.includes(cur)) $('rcNewCat').value = cur;
}

// 點品項按鈕：已經有這一行就數量 +1，沒有就加一行
function addItem(name, cat) {
  const hit = R.lines.find(l => l.item === name);
  if (hit) {
    hit.qty = round2((Number(hit.qty) || 0) + 1);
    renderLines(hit.key);
  } else {
    const it = R.items.find(x => x.name === name);
    const l = { key: ++uid, item: name, cat: it ? it.cat : cat || '', price: defPrice(it), qty: 1, note: '' };
    R.lines.push(l);
    renderLines(l.key);
    // 沒有預設單價（例如 Cleaning Supplies）：直接跳到單價讓人填
    if (l.price === '') { const inp = document.querySelector(`#rcLines [data-key="${l.key}"] [data-f="price"]`); if (inp) inp.focus(); }
  }
  msg();
  saveDraft();
}

// 清單裡沒有的：自己打字加一行，大類用選的
function addManual() {
  const name = $('rcNewItem').value.trim();
  if (!name) { $('rcNewItem').focus(); return; }
  const it = R.items.find(x => x.name.toLowerCase() === name.toLowerCase());
  addItem(it ? it.name : name, $('rcNewCat').value);
  $('rcNewItem').value = '';
}

function renderLines(flashKey) {
  $('rcLines').innerHTML = R.lines.length ? `<div class="rchead"><span>Item</span><span>Price</span><span>Qty</span><span>Amount</span><span>Note</span><span></span></div>` +
    R.lines.map(l => `<div class="rcline${l.key === flashKey ? ' flash' : ''}" data-key="${l.key}">` +
      `<span class="rname">${esc(l.item)}${l.cat ? `<small>${esc(l.cat)}</small>` : ''}</span>` +
      `<label class="rprice"><span>$</span><input data-f="price" type="number" min="0" step="0.01" inputmode="decimal" value="${l.price === '' ? '' : l.price}" placeholder="0.00" aria-label="Price of ${esc(l.item)}"></label>` +
      `<span class="rqty"><button type="button" data-a="dec" aria-label="Less">−</button><input data-f="qty" type="number" min="0" step="1" inputmode="decimal" value="${l.qty}" aria-label="Quantity of ${esc(l.item)}"><button type="button" data-a="inc" aria-label="More">+</button></span>` +
      `<span class="ramt">${fmtAmt(lineAmt(l))}</span>` +
      `<input class="rnote" data-f="note" type="text" maxlength="80" value="${esc(l.note || '')}" placeholder="Note" aria-label="Note for ${esc(l.item)}">` +
      `<button type="button" class="rdel" data-a="del" title="Remove" aria-label="Remove ${esc(l.item)}">×</button></div>`).join('')
    : '<p class="rempty">Tap an item above to start.</p>';
  renderTotal();
  if (R.loaded) renderQuick();
}

function renderTotal() {
  const total = R.lines.reduce((a, l) => a + lineAmt(l), 0);
  const qty = R.lines.reduce((a, l) => a + (Number(l.qty) || 0), 0);
  $('rcTotal').textContent = fmtAmt(total);
  $('rcCount').textContent = R.lines.length ? `${R.lines.length} lines · ${qty} pcs` : '';
  $('rcSubmit').disabled = !R.lines.length;
}

function saveDraft() {
  chrome.storage.local.set({ rcDraft: { date: R.date, lines: R.lines.map(({ key, ...l }) => l) } });
}

function msg(type, text) {
  const m = $('rcMsg');
  if (!text) { m.hidden = true; return; }
  m.className = 'msg ' + type; m.textContent = text; m.hidden = false;
}

async function submit() {
  R.date = $('rcDate').value;
  if (!R.date) return msg('err', 'Pick a date');
  for (const l of R.lines) {
    if (l.price === '' || !(Number(l.price) >= 0)) return msg('err', `${l.item}: enter a price`);
    if (!(Number(l.qty) > 0)) return msg('err', `${l.item}: quantity must be more than 0`);
    if (!(lineAmt(l) > 0)) return msg('err', `${l.item}: amount must be more than 0`);
  }
  const btn = $('rcSubmit');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const lines = R.lines.map(l => ({ item: l.item, cat: l.cat, price: Number(l.price), qty: Number(l.qty), note: (l.note || '').trim() }));
    const r = await Api.call({ action: 'expense.addMany', date: R.date, store: R.store, shop: R.shop, pay: R.pay, lines }, R.settings);
    if (!r.ok) throw new Error(r.error || 'Submit failed');
    // 記住這次的單價，下次同一品項就帶這個價錢
    lines.forEach(l => { const it = R.items.find(x => x.name === l.item); if (it) it.last = l.price; });
    const d = R.date;
    R.lines = [];
    saveDraft();
    renderLines();
    msg('ok', `Saved ${r.count} items · ${fmtAmt(r.total)} · ${R.store} · ${R.shop}`);
    Spend.reload(d);
  } catch (e) {
    msg('err', e.message);
  } finally {
    btn.textContent = 'Submit receipt';
    btn.disabled = !R.lines.length;
  }
}

window.Receipt = { shown };
})();
