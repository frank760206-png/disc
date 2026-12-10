/**
 * 營業額與排班 — 試算表端程式（Google Apps Script）v6
 * 營業額：直接填進「工作表1」當天那一格；該月份的表不存在時，以第一個月份表為範本自動複製。
 *         每次送出另外記在「更動紀錄」分頁。
 * 排班：  原始資料存在隱藏的「班表資料」分頁；「班表」分頁是一週一個區塊（員工一列、每天一欄、Total 分店）。
 *
 * 貼到：試算表 → 擴充功能 → Apps Script，取代全部內容（不要留 function myFunction() {）。
 */

// ★ 請改成你自己的密碼，擴充功能的設定頁要填一樣的
const TOKEN = '請改成你自己的密碼';

const MAIN_SHEET = 'MC'; // 原本叫「工作表1」，已改名成 MC
const MAIN_STORE = 'MC'; // 「MC」分頁是 MC 的營業額；其他店各用一個同名分頁（例如「QV」），格式跟工作表1 一樣
const LOG_SHEET = '更動紀錄';
const LOG_HEADERS = ['送出時間', '填寫人', '營業日期', '動作', 'Card', 'Cash', 'Panda', 'Wage',
  '收入合計', '寫入位置', '覆蓋前的值（Card/Cash/Panda/Wage）', '備註', '排班應付現金薪資'];

// 月份表的結構（以「1 號」那格日期為基準）
//   日期右邊依序是 Card、Cash、Panda、Wage
//   月份標題在 1 號上面第 3 列；整個表 36 列 × 5 欄（標題列 ~ IncomeTotal 列）
const TITLE_OFFSET = 3;
const BLOCK_ROWS = 36;
const BLOCK_COLS = 5;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ===================== 登入 =====================
// 管理者用上面的 TOKEN（任何姓名都可以）。
// 其他人在試算表的「使用者」分頁加一列：姓名、密碼；設定頁填一樣的姓名和密碼就能登入，填寫人會記成那個姓名。
const USER_SHEET = '使用者';

function checkLogin(data) {
  const token = String(data.token || '');
  if (token && token === TOKEN) return true;
  const name = String(data.name || '').trim();
  if (!token || !name) return false;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(USER_SHEET);
  if (!sh) {
    sh = ss.insertSheet(USER_SHEET);
    sh.getRange(1, 1, 1, 3).setValues([['姓名', '密碼', '備註']]).setFontWeight('bold').setBackground('#eef2f7');
    sh.setFrozenRows(1);
    sh.getRange('B:B').setNumberFormat('@'); // 密碼存成文字（例如 0123 不會變成 123）
    return false;
  }
  if (sh.getLastRow() < 2) return false;
  return sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues()
    .some(r => String(r[0]).trim() === name && String(r[1]) !== '' && String(r[1]) === token);
}

// 管理者清除測試資料：指定日期的營業額格子、營業額明細；可選擇清空更動紀錄
function adminClear(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const store = storeName(data.store);
  const dates = (data.dates || []).map(String).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));
  let detail = 0, log = 0;
  const det = ss.getSheetByName(DETAIL_SHEET);
  detailRows(ss).forEach(r => {
    if (dates.indexOf(r.date) >= 0 && r.store === store) { det.getRange(r.row, 1, 1, DETAIL_HEADERS.length).clearContent(); detail++; }
  });
  dates.forEach(d => reportUpdate(ss, store, d));
  if (data.clearLog) {
    const lg = ss.getSheetByName(LOG_SHEET);
    // 用清空內容而不是刪列：試算表不允許刪掉標題列以外的所有列
    if (lg && lg.getLastRow() > 1) { log = lg.getLastRow() - 1; lg.getRange(2, 1, log, lg.getLastColumn()).clearContent(); }
  }
  return { ok: true, cells: detail, detail, log };
}

// 用瀏覽器開啟部署網址時顯示，方便確認有沒有部署成功
function doGet() {
  return ContentService.createTextOutput('營業額記錄服務運作中');
}

// 只讀資料的動作不用排隊；會寫入試算表的動作才要鎖，避免兩個人同時寫亂掉
const READ_ONLY = ['ping', 'get', 'revenue.range', 'schedule.get', 'expense.list', 'expense.range', 'pay.list', 'pay.range', 'app.get', 'recent', 'item.list', 'rent.get'];

function doPost(e) {
  let data;
  try { data = JSON.parse(e.postData.contents || '{}'); } catch (err) { return json({ ok: false, error: 'Bad request' }); }
  const lock = READ_ONLY.indexOf(data.action) >= 0 ? null : LockService.getScriptLock();
  if (lock && !lock.tryLock(30000)) return json({ ok: false, error: 'Busy, please try again' });
  try {
    if (!checkLogin(data)) return json({ ok: false, error: '姓名或密碼錯誤，請檢查設定' });

    const action = data.action || 'add';
    if (action === 'admin.clear') return json(data.token === TOKEN ? adminClear(data) : { ok: false, error: '只有管理者可以清除資料' });
    if (action === 'ping') return json({ ok: true, version: 24 });
    if (action === 'recent') return json({ ok: true, rows: recent(String(data.name || '').trim()) });
    if (action === 'add') return add(data);
    if (action === 'get') return json(getDay(data));
    if (action === 'revenue.range') return json(revenueRange(data));
    if (action === 'schedule.get') return json(scheduleGet(data));
    if (action === 'schedule.save') return json(scheduleSave(data));
    if (action === 'schedule.render') return json(scheduleRender(data));
    if (action === 'expense.list') return json(expenseList(data));
    if (action === 'expense.add') return json(expenseAdd(data));
    if (action === 'item.list') return json(itemList());
    if (action === 'rent.get') return json(rentGet());
    if (action === 'rent.add') return json(rentAdd(data));
    if (action === 'rent.delete') return json(rentDelete(data));
    if (action === 'rent.lease') return json(rentLeaseSave(data));
    if (action === 'rent.change') return json(rentChange(data));
    if (action === 'rent.leaseDelete') return json(rentLeaseDelete(data));
    if (action === 'rent.rename') return json(rentRoomRename(data));
    if (action === 'rent.addCat') return json(rentAddCat(data));
    if (action === 'expense.addShop') return json(expenseAddShop(data));
    if (action === 'expense.delete') return json(expenseDelete(data));
    if (action === 'expense.range') return json(expenseRange(data));
    if (action === 'expense.addCat') return json(expenseAddCat(data));
    if (action === 'app.get') return json(appGet(data));
    if (action === 'app.setHidden') return json(data.token === TOKEN ? appSetHidden(data) : { ok: false, error: '只有管理者可以設定' });
    if (action === 'pay.list') return json(payList(data));
    if (action === 'pay.add') return json(payAdd(data));
    if (action === 'pay.delete') return json(payDelete(data));
    if (action === 'pay.range') return json(payRange(data));
    if (action === 'loan.get') return json(loanGet());
    if (action === 'loan.pay') return json(loanPay(data));
    if (action === 'loan.undo') return json(loanUndo(data));
    if (action === 'loan.depositRate') return json(loanDepositRate(data));
    if (action === 'loan.refresh') return json(loanRefresh());
    return json({ ok: false, error: '未知的動作' });
  } catch (err) {
    return json({ ok: false, error: String(err && err.message || err) });
  } finally {
    if (lock) lock.releaseLock();
  }
}

// ===================== 營業額 =====================

function parseDay(date) {
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error('日期格式錯誤');
  const y = +m[1], mon = +m[2], day = +m[3];
  if (mon < 1 || mon > 12 || day < 1 || day > new Date(y, mon, 0).getDate()) {
    throw new Error('沒有這一天，請確認日期');
  }
  return { y, mon, day };
}

// 讀某一天已經填的數字
// 這間店的月份表分頁；create 時找不到就新建（月份表之後再從工作表1 複製格式）
function storeName(v) {
  const s = String(v || '').trim();
  return s || MAIN_STORE;
}
function storeSheetName(store) {
  return storeName(store) === MAIN_STORE ? MAIN_SHEET : storeName(store);
}
function storeSheet(ss, store, create) {
  const name = storeSheetName(store);
  let sh = ss.getSheetByName(name);
  if (!sh && create && name !== MAIN_SHEET) sh = ss.insertSheet(name);
  return sh;
}

function getDay(data) {
  const date = String(data.date || '');
  parseDay(date);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const store = storeName(data.store);
  const tz = ss.getSpreadsheetTimeZone();
  const det = findDetail(ss, date, store);
  if (!det) return { ok: true, exists: false, existsRev: false, existsWage: false };
  const g = h => det.v[DCOL(h)];
  const filled = x => x !== '' && x !== null && x !== undefined;
  const out = { ok: true };
  REV_FIELDS.forEach(f => (out[f[0]] = g(f[1])));
  const delivery = DELIVERY_KEYS.reduce((a, k) => a + (Number(out[k]) || 0), 0);
  out.card = g('Eftpos'); out.cash = g('Cash'); out.panda = delivery || ''; out.wage = g('現金薪資');
  out.note = g('備註');
  out.wageCash = g('現金薪資'); out.wageTransfer = g('轉帳薪資'); out.wageSuper = g('Super'); out.wageAnnual = g('Annual');
  out.existsRev = REV_FIELDS.some(f => filled(g(f[1])));
  out.existsWage = ['現金薪資', '轉帳薪資', 'Super', 'Annual'].some(h => filled(g(h)));
  out.exists = out.existsRev || out.existsWage;
  out.filledAt = fmtStamp(g('營業額更新時間'), tz);
  out.filledBy = String(g('營業額填寫人') || '');
  out.wageAt = fmtStamp(g('薪資更新時間'), tz);
  out.wageBy = String(g('薪資填寫人') || '');
  // 沒有填寫時間的舊資料：從「更動紀錄」找最後一次送出（只有 MC 有舊資料）
  if (out.existsRev && !out.filledAt && store === MAIN_STORE) {
    const log = ss.getSheetByName(LOG_SHEET);
    if (log && log.getLastRow() > 1) {
      const rows = log.getRange(2, 1, log.getLastRow() - 1, 3).getValues();
      for (let i = rows.length - 1; i >= 0; i--) {
        const d = rows[i][2] instanceof Date ? Utilities.formatDate(rows[i][2], tz, 'yyyy-MM-dd') : String(rows[i][2]);
        if (d !== date) continue;
        out.filledAt = fmtStamp(rows[i][0], tz);
        out.filledBy = String(rows[i][1] || '');
        break;
      }
    }
  }
  return out;
}

// 一段期間每天的營業額（給月份檢視用）
function revenueRange(data) {
  const from = String(data.from || ''), to = String(data.to || '');
  parseDay(from); parseDay(to);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const store = storeName(data.store);
  const days = {};
  detailRows(ss).forEach(r => {
    if (r.store !== store || r.date < from || r.date > to) return;
    const x = dayValues(r.v);
    if (x.some(v => v !== '')) days[r.date] = { card: x[0], cash: x[1], panda: x[2], wage: x[3] };
  });
  return { ok: true, days: days };
}

// ===================== 營業額明細（Eftpos、Cash、各外送、薪資） =====================
// 工作表1 的月份表格式不動：Card 欄放 Eftpos、Cash 欄放現金、Panda 欄放所有外送的合計、Wage 欄放現金薪資。
// 每個欄位的細項另外記在「營業額明細」，一天一列。
const REV_FIELDS = [['eftpos', 'Eftpos'], ['cash', 'Cash'], ['panda', 'Panda'], ['pandaPay', 'Panda pay'], ['uber', 'Uber'],
  ['doordash', 'Doordash']];
const DELIVERY_KEYS = ['panda', 'pandaPay', 'uber', 'doordash'];
const DETAIL_SHEET = '營業額明細';
const DETAIL_HEADERS = ['營業日期'].concat(REV_FIELDS.map(f => f[1]), ['收入合計', '現金薪資', '轉帳薪資', '備註',
  '營業額填寫人', '營業額更新時間', '薪資填寫人', '薪資更新時間', '店', 'Super', 'Annual']);
const DCOL = h => DETAIL_HEADERS.indexOf(h); // 欄位在明細列裡的位置（0 起算）

function getDetailSheet(ss) {
  const sh = ss.getSheetByName(DETAIL_SHEET);
  if (!sh) return getTableSheet(ss, DETAIL_SHEET, DETAIL_HEADERS, [1]);
  // 舊版的明細分頁補上「店」欄
  DETAIL_HEADERS.forEach((h, i) => { if (sh.getRange(1, i + 1).getValue() === '') sh.getRange(1, i + 1).setValue(h).setFontWeight('bold'); });
  return sh;
}

// 一天一間店一列；舊資料沒有「店」的當成 MC
function findDetail(ss, date, store) {
  const sh = ss.getSheetByName(DETAIL_SHEET);
  if (!sh || sh.getLastRow() < 2) return null;
  const st = storeName(store);
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, DETAIL_HEADERS.length).getValues();
  for (let i = 0; i < rows.length; i++) {
    if (fmtDate(rows[i][0]) === date && storeName(rows[i][DCOL('店')]) === st) return { row: i + 2, v: rows[i] };
  }
  return null;
}

// 更新明細列裡指定的欄位，其他欄位保留
function upsertDetail(ss, date, store, fields) {
  const sh = getDetailSheet(ss);
  const hit = findDetail(ss, date, store);
  const v = hit ? hit.v.slice() : DETAIL_HEADERS.map((h, i) => (i === 0 ? date : ''));
  v[DCOL('店')] = storeName(store);
  Object.keys(fields).forEach(h => { v[DCOL(h)] = fields[h]; });
  if (hit) sh.getRange(hit.row, 1, 1, v.length).setValues([v]);
  else sh.appendRow(v);
}

// 明細全部讀出來：[{ row, date, store, v }]（清空過的列略過）
function detailRows(ss) {
  const sh = ss.getSheetByName(DETAIL_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  const tz = ss.getSpreadsheetTimeZone();
  return sh.getRange(2, 1, sh.getLastRow() - 1, DETAIL_HEADERS.length).getValues().map((v, i) => ({
    row: i + 2, v,
    date: v[0] instanceof Date ? Utilities.formatDate(v[0], tz, 'yyyy-MM-dd') : String(v[0]).trim(),
    store: storeName(v[DCOL('店')])
  })).filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.date));
}

// 月份表一天的四格：Card（Eftpos）、Cash、Panda（所有外送合計）、Wage（現金薪資）
function dayValues(v) {
  const n = h => numOrBlank(v[DCOL(h)]);
  const delivery = DELIVERY_KEYS.reduce((a, k) => a + (Number(v[DCOL(REV_FIELDS.find(f => f[0] === k)[1])]) || 0), 0);
  return [n('Eftpos'), n('Cash'), delivery || '', n('現金薪資')];
}

// ===================== 月份表（報表） =====================
// 正式資料只存在「營業額明細」。MC、QV 分頁的月份表是依明細產生的報表：
// 存檔時只更新那一天的格子；那個月還沒有表就整張重新產生（月份照順序排）。
const REPORT_TPL = '月份表範本';
const RPT_TOP = 3, RPT_COL = 2;           // 第一個月份表的標題格位置
const RPT_STEP = BLOCK_COLS + 1;          // 每個月份表之間空一欄
const monthLabel = (y, mon) => `${MONTHS[mon - 1]} ${y}`;

function reportTemplate(ss) {
  let sh = ss.getSheetByName(REPORT_TPL);
  if (sh) return sh;
  const tz = ss.getSpreadsheetTimeZone();
  const main = ss.getSheetByName(MAIN_SHEET);
  const t = main && main.getLastRow() ? findTemplate(main, tz) : null;
  if (!t) throw new Error('找不到可以當範本的月份表');
  sh = ss.insertSheet(REPORT_TPL);
  main.getRange(t.row - TITLE_OFFSET, t.col, BLOCK_ROWS, BLOCK_COLS).copyTo(sh.getRange(RPT_TOP, RPT_COL, BLOCK_ROWS, BLOCK_COLS));
  for (let i = 0; i < BLOCK_COLS; i++) sh.setColumnWidth(RPT_COL + i, main.getColumnWidth(t.col + i));
  sh.getRange(RPT_TOP + TITLE_OFFSET, RPT_COL + 1, 31, BLOCK_COLS - 1).clearContent();
  sh.hideSheet();
  return sh;
}

// 整張重新產生：這間店明細裡有的月份＋這個月，舊的在左、新的在右
function reportRebuild(ss, store) {
  store = storeName(store);
  const tpl = reportTemplate(ss);
  const name = storeSheetName(store);
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  const tz = ss.getSpreadsheetTimeZone();
  const rows = detailRows(ss).filter(r => r.store === store);
  const byDate = {};
  rows.forEach(r => (byDate[r.date] = dayValues(r.v)));
  const months = Array.from(new Set(rows.map(r => r.date.slice(0, 7)).concat([Utilities.formatDate(new Date(), tz, 'yyyy-MM')]))).sort();
  const full = sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns());
  full.breakApart();
  sh.clear();
  const needCols = RPT_COL + months.length * RPT_STEP - sh.getMaxColumns();
  if (needCols > 0) sh.insertColumnsAfter(sh.getMaxColumns(), needCols);
  const needRows = RPT_TOP + BLOCK_ROWS - sh.getMaxRows();
  if (needRows > 0) sh.insertRowsAfter(sh.getMaxRows(), needRows);
  const src = tpl.getRange(RPT_TOP, RPT_COL, BLOCK_ROWS, BLOCK_COLS);
  const widths = [];
  for (let i = 0; i < BLOCK_COLS; i++) widths.push(tpl.getColumnWidth(RPT_COL + i));
  months.forEach((k, idx) => {
    const col = RPT_COL + idx * RPT_STEP;
    const [y, mon] = k.split('-').map(Number);
    src.copyTo(sh.getRange(RPT_TOP, col, BLOCK_ROWS, BLOCK_COLS));
    widths.forEach((w, i) => sh.setColumnWidth(col + i, w));
    sh.getRange(RPT_TOP, col).setNumberFormat('@').setValue(monthLabel(y, mon));
    const dim = new Date(y, mon, 0).getDate();
    const vals = [];
    for (let d = 1; d <= 31; d++) {
      const date = `${k}-${pad(d)}`;
      vals.push(d <= dim ? [date].concat(byDate[date] || ['', '', '', '']) : ['', '', '', '', '']);
    }
    sh.getRange(RPT_TOP + TITLE_OFFSET, col, 31, BLOCK_COLS).setValues(vals);
  });
  return months.length;
}

// 存檔後更新那一天的格子；找不到那個月的表就整張重新產生
function reportUpdate(ss, store, date) {
  store = storeName(store);
  const sh = ss.getSheetByName(storeSheetName(store));
  const d = parseDay(date);
  if (sh && sh.getLastColumn() >= RPT_COL && !ss.getSheetByName(REPORT_TPL)) return reportRebuild(ss, store);
  if (sh && sh.getLastColumn() >= RPT_COL) {
    const titles = sh.getRange(RPT_TOP, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    const c = titles.indexOf(monthLabel(d.y, d.mon));
    if (c >= 0) {
      const det = findDetail(ss, date, store);
      sh.getRange(RPT_TOP + TITLE_OFFSET + d.day - 1, c + 2, 1, BLOCK_COLS - 1).setValues([det ? dayValues(det.v) : ['', '', '', '']]);
      return 0;
    }
  }
  return reportRebuild(ss, store);
}

// 試算表選單：手動重新產生月份表
function onOpen() {
  SpreadsheetApp.getUi().createMenu('DISC').addItem('重新產生月份表（MC、QV）', 'reportRebuildAll').addToUi();
}
function reportRebuildAll() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const stores = Array.from(new Set(detailRows(ss).map(r => r.store).concat([MAIN_STORE])));
  stores.forEach(st => reportRebuild(ss, st));
}

function fmtStamp(d, tz) {
  return d instanceof Date ? Utilities.formatDate(d, tz, 'yyyy/MM/dd HH:mm') : '';
}

// 找日期格；找不到就建立該月份的表
function dayCell(ss, sheet, date, d) {
  throw new Error('dayCell 已停用：營業額改存在「營業額明細」');
}

// 營業額：Eftpos、Cash、各外送
function addRevenue(data, d, name) {
  const date = String(data.date);
  const vals = REV_FIELDS.map(f => toNum(data[f[0]]));
  if (vals.some(n => isNaN(n) || n < 0)) return { ok: false, error: '金額必須是 0 以上的數字' };
  if (vals.every(n => n === 0)) return { ok: false, error: '金額全部是 0，請確認' };
  const by = {}; REV_FIELDS.forEach((f, i) => (by[f[0]] = vals[i]));
  const delivery = DELIVERY_KEYS.reduce((a, k) => a + by[k], 0);
  const income = vals.reduce((a, n) => a + n, 0);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const store = storeName(data.store);
  const det = findDetail(ss, date, store);
  const existing = det ? dayValues(det.v).slice(0, 3) : ['', '', ''];
  const hasExisting = existing.some(v => v !== '' && v !== null);
  if (hasExisting && !data.force) {
    return { ok: false, duplicate: true, existing: { eftpos: existing[0], cash: existing[1], delivery: existing[2] } };
  }
  const note = safe(String(data.note || ''));
  const fields = { '收入合計': income, '備註': note, '營業額填寫人': safe(name), '營業額更新時間': new Date() };
  REV_FIELDS.forEach(f => (fields[f[1]] = by[f[0]] || ''));
  upsertDetail(ss, date, store, fields);
  const created = reportUpdate(ss, store, date) > 0;
  const detail = REV_FIELDS.filter(f => by[f[0]]).map(f => `${f[1]} ${by[f[0]]}`).join('、');
  getLogSheet(ss).appendRow([
    new Date(), safe(name), date, (hasExisting ? '覆蓋' : '新增') + `營業額（${store}）`,
    by.eftpos, by.cash, delivery, '', income,
    DETAIL_SHEET,
    hasExisting ? existing.map(v => (v === '' ? '-' : v)).join(' / ') : '',
    [detail, note].filter(Boolean).join('｜'), ''
  ]);
  return { ok: true, income, cell: DETAIL_SHEET, created, month: `${MONTHS[d.mon - 1]} ${d.y}` };
}

// 薪資：現金寫進工作表1 的 Wage，轉帳記在明細
function addWage(data, d, name) {
  const date = String(data.date);
  const cashW = toNum(data.wageCash), trW = toNum(data.wageTransfer);
  const superW = toNum(data.wageSuper), annualW = toNum(data.wageAnnual);
  if ([cashW, trW, superW, annualW].some(n => isNaN(n) || n < 0)) return { ok: false, error: '薪資必須是 0 以上的數字' };
  if (!cashW && !trW && !superW && !annualW) return { ok: false, error: '請至少填一項薪資' };
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const store = storeName(data.store);
  const det = findDetail(ss, date, store);
  const g = h => (det ? det.v[DCOL(h)] : '');
  const filled = v => v !== '' && v !== null && v !== undefined;
  const hasExisting = ['現金薪資', '轉帳薪資', 'Super', 'Annual'].some(h => filled(g(h)));
  if (hasExisting && !data.force) {
    return { ok: false, duplicate: true, existing: { wageCash: g('現金薪資'), wageTransfer: g('轉帳薪資'), wageSuper: g('Super'), wageAnnual: g('Annual') } };
  }
  upsertDetail(ss, date, store, { '現金薪資': cashW || '', '轉帳薪資': trW || '', 'Super': superW || '', 'Annual': annualW || '', '薪資填寫人': safe(name), '薪資更新時間': new Date() });
  const created = reportUpdate(ss, store, date) > 0;
  getLogSheet(ss).appendRow([
    new Date(), safe(name), date, (hasExisting ? '覆蓋' : '新增') + `薪資（${store}）`,
    '', '', '', cashW, '', DETAIL_SHEET,
    hasExisting ? `${g('現金薪資') === '' ? '-' : g('現金薪資')} / 轉帳 ${g('轉帳薪資') === '' ? '-' : g('轉帳薪資')}` : '',
    [trW ? `轉帳 ${trW}` : '', superW ? `Super ${superW}` : '', annualW ? `Annual ${annualW}` : ''].filter(Boolean).join('、'), ''
  ]);
  return { ok: true, wageCash: cashW, wageTransfer: trW, wageSuper: superW, wageAnnual: annualW, created, month: `${MONTHS[d.mon - 1]} ${d.y}` };
}

function add(data) {
  const date = String(data.date || '');
  let d;
  try { d = parseDay(date); } catch (e) { return json({ ok: false, error: e.message }); }
  const { y, mon, day } = d;

  const name = String(data.name || '').trim();
  if (!name) return json({ ok: false, error: '請先在設定頁填寫姓名' });
  if (data.part === 'rev') return json(addRevenue(data, d, name));
  if (data.part === 'wage') return json(addWage(data, d, name));
  return json({ ok: false, error: '版本太舊，請重新整理 App 再送出' });

  const nums = ['card', 'cash', 'panda', 'wage'].map(k => toNum(data[k]));
  if (nums.some(n => isNaN(n) || n < 0)) return json({ ok: false, error: '金額必須是 0 以上的數字' });
  if (nums.every(n => n === 0)) return json({ ok: false, error: '金額全部是 0，請確認' });
  const income = nums[0] + nums[1] + nums[2];

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(MAIN_SHEET);
  if (!sheet) return json({ ok: false, error: `找不到「${MAIN_SHEET}」分頁` });
  const tz = ss.getSpreadsheetTimeZone();

  // 找當天的日期格；找不到就建立該月份的表
  let created = false;
  let pos = findDateCell(sheet, date, tz);
  if (!pos) {
    const first = createMonthBlock(sheet, y, mon, tz);
    pos = { row: first.row + day - 1, col: first.col };
    created = true;
  }

  const target = sheet.getRange(pos.row, pos.col + 1, 1, 4);
  const existing = target.getValues()[0];
  const hasExisting = existing.some(v => v !== '' && v !== null);
  if (hasExisting && !data.force) {
    return json({
      ok: false, duplicate: true,
      existing: { card: existing[0], cash: existing[1], panda: existing[2], wage: existing[3] }
    });
  }

  target.setValues([nums.map(n => (n === 0 ? '' : n))]);
  const cell = target.getA1Notation();

  const expected = data.expectedWage === '' || data.expectedWage == null ? '' : toNum(data.expectedWage);
  getLogSheet(ss).appendRow([
    new Date(), safe(name), date, hasExisting ? '覆蓋' : '新增',
    nums[0], nums[1], nums[2], nums[3], income,
    `${MAIN_SHEET}!${cell}`,
    hasExisting ? existing.map(v => (v === '' ? '-' : v)).join(' / ') : '',
    safe(String(data.note || '')),
    isNaN(expected) ? '' : expected
  ]);

  return json({ ok: true, income: income, wage: nums[3], cell: cell, created: created,
    month: `${MONTHS[mon - 1]} ${y}` });
}

// 在工作表1 找符合日期的格子（只認真正的日期格）
function findDateCell(sheet, date, tz) {
  const values = sheet.getDataRange().getValues();
  for (let r = 0; r < values.length; r++) {
    for (let c = 0; c < values[r].length; c++) {
      const v = values[r][c];
      if (v instanceof Date && Utilities.formatDate(v, tz, 'yyyy-MM-dd') === date) {
        return { row: r + 1, col: c + 1 };
      }
    }
  }
  return null;
}

// 找範本：工作表1 裡第一個「1 號，下一格是 2 號」的日期格
function findTemplate(sheet, tz) {
  const values = sheet.getDataRange().getValues();
  for (let r = 0; r < values.length - 1; r++) {
    for (let c = 0; c < values[r].length; c++) {
      const v = values[r][c], next = values[r + 1][c];
      if (v instanceof Date && next instanceof Date &&
          Utilities.formatDate(v, tz, 'd') === '1' && Utilities.formatDate(next, tz, 'd') === '2') {
        return { row: r + 1, col: c + 1 };
      }
    }
  }
  return null;
}

// 複製範本到最右邊，改成指定年月；回傳新表「1 號」日期格的位置
function createMonthBlock(sheet, y, mon, tz) {
  // 新店的分頁還沒有月份表時，從工作表1 複製格式
  let tpl = sheet, t = sheet.getLastRow() ? findTemplate(sheet, tz) : null;
  if (!t && sheet.getName() !== MAIN_SHEET) {
    tpl = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MAIN_SHEET);
    t = tpl && findTemplate(tpl, tz);
  }
  if (!t) throw new Error(`「${MAIN_SHEET}」裡找不到可以當範本的月份表（需要有 1 號、2 號的日期格）`);

  const top = t.row - TITLE_OFFSET;
  if (top < 1) throw new Error('範本月份表的位置不符合預期');
  const newCol = sheet.getLastColumn() ? sheet.getLastColumn() + 2 : t.col; // 跟前一個表空一欄；新分頁放在跟工作表1 一樣的位置
  const need = newCol + BLOCK_COLS - 1 - sheet.getMaxColumns();
  if (need > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), need);
  const needRows = top + BLOCK_ROWS - 1 - sheet.getMaxRows();
  if (needRows > 0) sheet.insertRowsAfter(sheet.getMaxRows(), needRows);

  const src = tpl.getRange(top, t.col, BLOCK_ROWS, BLOCK_COLS);
  const dst = sheet.getRange(top, newCol, BLOCK_ROWS, BLOCK_COLS);
  src.copyTo(dst); // 格式、框線、合併儲存格、加總公式一起複製
  for (let i = 0; i < BLOCK_COLS; i++) sheet.setColumnWidth(newCol + i, tpl.getColumnWidth(t.col + i));

  sheet.getRange(top, newCol).setValue(`${MONTHS[mon - 1]} ${y}`);
  const daysInMonth = new Date(y, mon, 0).getDate();
  const dates = [];
  for (let d = 1; d <= 31; d++) {
    dates.push([d <= daysInMonth ? `${y}-${pad(mon)}-${pad(d)}` : '']);
  }
  sheet.getRange(t.row, newCol, 31, 1).setValues(dates);
  sheet.getRange(t.row, newCol + 1, 31, 4).clearContent();

  return { row: t.row, col: newCol };
}

// 這個人最近 5 筆（從更動紀錄讀）
function recent(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LOG_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const last = sheet.getLastRow();
  const start = Math.max(2, last - 199);
  return sheet.getRange(start, 1, last - start + 1, 12).getValues()
    .filter(r => !name || String(r[1]) === name)
    .slice(-5)
    .reverse()
    .map(r => ({ date: fmtDate(r[2]), total: r[8], action: r[3] }));
}

function getLogSheet(ss) {
  let sheet = ss.getSheetByName(LOG_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(LOG_SHEET);
    sheet.appendRow(LOG_HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, LOG_HEADERS.length).setFontWeight('bold').setBackground('#eef2f7');
    sheet.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm');
    sheet.getRange('C:C').setNumberFormat('@'); // 營業日期存成文字，避免被轉格式
    sheet.getRange('E:I').setNumberFormat('#,##0');
  } else if (sheet.getRange(1, LOG_HEADERS.length).getValue() === '') {
    // 舊版的紀錄分頁補上新欄位標題
    sheet.getRange(1, LOG_HEADERS.length).setValue(LOG_HEADERS[LOG_HEADERS.length - 1])
      .setFontWeight('bold').setBackground('#eef2f7');
  }
  return sheet;
}

// ===================== 排班 =====================
const STAFF_SHEET = '員工';
const DATA_SHEET = '班表資料';   // 程式讀寫用（隱藏）
const VIEW_SHEET = '班表';       // 給人看的週區塊
const STAFF_HEADERS = ['員工', '顏色', '現金時薪', '轉帳時薪', '預設店', '預設時數', '備註'];
const STAFF_COLS = 8; // 讀寫時多清一欄，把上一版多出來的欄位清掉
const SHIFT_HEADERS = ['日期', '員工', '開始', '結束', '時數', '備註', '更新時間', '店'];
const EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thur', 'Fri', 'Sat'];

function weekDates(weekStart) {
  const m = String(weekStart || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error('週的日期格式錯誤');
  const out = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(+m[1], +m[2] - 1, +m[3] + i, 12);
    out.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  }
  return out;
}

function getTableSheet(ss, name, headers, textCols) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.setFrozenRows(1);
  }
  if (sheet.getMaxColumns() < headers.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  sheet.getRange(1, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setBackground('#eef2f7');
  // 日期、時間存成文字，避免被試算表自動轉格式
  (textCols || []).forEach(c => sheet.getRange(1, c, sheet.getMaxRows(), 1).setNumberFormat('@'));
  return sheet;
}

// 原始資料分頁；舊版的「班表」（條列式）會自動改名成「班表資料」
function getDataSheet(ss, create) {
  let s = ss.getSheetByName(DATA_SHEET);
  if (!s) {
    const old = ss.getSheetByName(VIEW_SHEET);
    if (old && String(old.getRange(1, 1).getValue()) === '日期' && String(old.getRange(1, 2).getValue()) === '員工') {
      old.setName(DATA_SHEET);
    } else if (create) {
      ss.insertSheet(DATA_SHEET);
    } else {
      return null;
    }
    s = getTableSheet(ss, DATA_SHEET, SHIFT_HEADERS, [1, 3, 4, 8]);
    try { s.hideSheet(); } catch (e) { /* 只剩這一個分頁時無法隱藏 */ }
  }
  return s;
}

function readRows(sheet, width) {
  const n = sheet.getLastRow() - 1;
  return n > 0 ? sheet.getRange(2, 1, n, width).getValues() : [];
}

function fmtTime(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'HH:mm');
  }
  const s = String(v).trim();
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  return m ? `${pad(+m[1])}:${m[2]}` : s;
}

function toMinutes(t) {
  const m = String(t).match(/^(\d{2}):(\d{2})$/);
  return m ? +m[1] * 60 + +m[2] : NaN;
}

const numOrBlank = v => (v === '' || v == null || isNaN(Number(v)) ? '' : Number(v));

function readStaff(ss) {
  const sheet = ss.getSheetByName(STAFF_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const head = sheet.getRange(1, 1, 1, 6).getValues()[0].map(String);
  const oldFmt = head[2] === '時薪' && head[3] === '付款方式';   // v3：一個時薪＋付款方式
  const v4 = head[5] === '預設上班';                             // v4：預設上班、預設下班
  return readRows(sheet, STAFF_COLS)
    .filter(r => String(r[0]).trim())
    .map(r => {
      const p = { name: String(r[0]).trim(), color: String(r[1] || '') };
      if (oldFmt) {
        const rate = numOrBlank(r[2]);
        p.rateCash = String(r[3]) === '轉帳' ? '' : rate;
        p.rateTransfer = String(r[3]) === '轉帳' ? rate : '';
        p.store = ''; p.defLen = ''; p.note = '';
      } else if (v4) {
        p.rateCash = numOrBlank(r[2]);
        p.rateTransfer = numOrBlank(r[3]);
        p.store = String(r[4] || '');
        const a = toMinutes(fmtTime(r[5])), b = toMinutes(fmtTime(r[6]));
        p.defLen = !isNaN(a) && !isNaN(b) && b > a ? round2((b - a) / 60) : '';
        p.note = String(r[7] || '');
      } else {
        p.rateCash = numOrBlank(r[2]);
        p.rateTransfer = numOrBlank(r[3]);
        p.store = String(r[4] || '');
        p.defLen = numOrBlank(r[5]);
        p.note = String(r[6] || '');
      }
      return p;
    });
}

function readShifts(ss) {
  const sheet = getDataSheet(ss, false);
  if (!sheet) return [];
  return readRows(sheet, SHIFT_HEADERS.length)
    .map(r => {
      const off = String(r[2]).trim().toLowerCase() === 'off';
      return { date: fmtDate(r[0]), name: String(r[1]).trim(), start: off ? '' : fmtTime(r[2]), end: off ? '' : fmtTime(r[3]),
        note: String(r[5] || ''), store: String(r[7] || ''), off: off };
    })
    .filter(s => /^\d{4}-\d{2}-\d{2}$/.test(s.date) && s.name);
}

function scheduleGet(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const dates = weekDates(data.weekStart);
  const set = new Set(dates);
  const rows = readShifts(ss).filter(s => set.has(s.date));
  return {
    ok: true, weekStart: dates[0], staff: readStaff(ss),
    shifts: rows.filter(s => !s.off).map(s => ({ date: s.date, name: s.name, start: s.start, end: s.end, note: s.note, store: s.store })),
    offs: rows.filter(s => s.off).map(s => ({ date: s.date, name: s.name }))
  };
}

function scheduleSave(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const dates = weekDates(data.weekStart);
  const set = new Set(dates);
  const now = new Date();

  const clean = [];
  (data.shifts || []).forEach((s, i) => {
    const name = String(s.name || '').trim();
    const a = toMinutes(s.start), b = toMinutes(s.end);
    if (!set.has(s.date)) throw new Error(`第 ${i + 1} 個班的日期不在這一週`);
    if (!name) throw new Error(`第 ${i + 1} 個班沒有員工`);
    if (isNaN(a) || isNaN(b) || a >= b || b > 24 * 60) throw new Error(`${name} ${s.date} 的上下班時間不正確`);
    clean.push([s.date, safe(name), s.start, s.end, Math.round((b - a) / 60 * 100) / 100, safe(String(s.note || '')), now, safe(String(s.store || ''))]);
  });
  (data.offs || []).forEach(o => {
    const name = String(o.name || '').trim();
    if (set.has(o.date) && name) clean.push([o.date, safe(name), 'off', '', 0, '', now, '']);
  });

  // 原始資料：保留其他週，取代這一週
  const sheet = getDataSheet(ss, true);
  getTableSheet(ss, DATA_SHEET, SHIFT_HEADERS, [1, 3, 4, 8]); // 舊版補上「店」欄
  const W = SHIFT_HEADERS.length;
  const keep = readRows(sheet, W)
    .map(r => [fmtDate(r[0]), r[1], String(r[2]).toLowerCase() === 'off' ? 'off' : fmtTime(r[2]), fmtTime(r[3]), r[4], r[5], r[6], r[7]])
    .filter(r => r[0] && !set.has(r[0]));
  const all = keep.concat(clean).sort((x, y) => (x[0] + x[2] + x[1]).localeCompare(y[0] + y[2] + y[1]));
  const old = sheet.getLastRow() - 1;
  if (old > 0) sheet.getRange(2, 1, old, W).clearContent();
  if (all.length) sheet.getRange(2, 1, all.length, W).setValues(all);
  sheet.getRange(2, 5, Math.max(all.length, 1), 1).setNumberFormat('0.##');
  sheet.getRange(2, 7, Math.max(all.length, 1), 1).setNumberFormat('yyyy-mm-dd hh:mm');

  // 員工名單：整份取代
  if (Array.isArray(data.staff)) {
    const st = getTableSheet(ss, STAFF_SHEET, STAFF_HEADERS);
    st.getRange(1, STAFF_HEADERS.length + 1, 1, STAFF_COLS - STAFF_HEADERS.length).clearContent();
    st.getRange(1, 6, st.getMaxRows(), 1).setNumberFormat('0.##');
    const rows = data.staff
      .map(p => [
        safe(String(p.name || '').trim()), String(p.color || ''),
        numOrBlank(p.rateCash), numOrBlank(p.rateTransfer),
        safe(String(p.store || '')), numOrBlank(p.defLen), safe(String(p.note || ''))
      ])
      .filter(r => r[0]);
    const o = st.getLastRow() - 1;
    if (o > 0) st.getRange(2, 1, o, STAFF_COLS).clearContent();
    if (rows.length) st.getRange(2, 1, rows.length, STAFF_HEADERS.length).setValues(rows);
  }

  let viewError = '';
  try { renderView(ss, data.prefs || {}); } catch (e) { viewError = String(e && e.message || e); }
  return { ok: true, count: clean.length, viewError: viewError };
}

function scheduleRender(data) {
  renderView(SpreadsheetApp.getActiveSpreadsheet(), data.prefs || {});
  return { ok: true };
}

// ---- 日期 ----
function dParts(s) { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; }
function dowOf(s) { const p = dParts(s); return new Date(p.y, p.m - 1, p.d, 12).getDay(); }
function addDaysStr(s, n) { const p = dParts(s); const d = new Date(p.y, p.m - 1, p.d + n, 12); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
// 10:00 → 10、17:00 → 5、20:30 → 8:30（跟手寫班表一樣）
function t12(hm) {
  const [h, m] = hm.split(':').map(Number);
  const hh = h % 12 || 12;
  return m ? `${hh}:${pad(m)}` : String(hh);
}
const round2 = n => Math.round(n * 100) / 100;

// 「班表」分頁：一週一個區塊，員工一列、每天一欄（跟原本手寫的格式一樣）
function renderView(ss, prefs) {
  const startDay = Number.isInteger(prefs.startDay) ? prefs.startDay : 1;
  const stores = Array.isArray(prefs.stores) && prefs.stores.length ? prefs.stores : ['MC', 'QV'];
  // 店的簡稱（後台可改）；沒設就用第一個字母
  const short = prefs.storeShort || {};
  const letters = {};
  stores.forEach(c => {
    const l = c.charAt(0).toUpperCase();
    letters[c] = short[c] || (stores.filter(x => x.charAt(0).toUpperCase() === l).length > 1 ? c : l);
  });
  const staff = readStaff(ss);
  const info = new Map(staff.map(p => [p.name, p]));
  const rows = readShifts(ss);
  const names = staff.map(p => p.name);
  rows.forEach(s => { if (!names.includes(s.name)) names.push(s.name); });

  const weeks = new Map();
  rows.forEach(s => {
    const ws = addDaysStr(s.date, -((dowOf(s.date) - startDay + 7) % 7));
    if (!weeks.has(ws)) weeks.set(ws, []);
    weeks.get(ws).push(s);
  });
  const keys = Array.from(weeks.keys()).sort();

  const W = 12; // A..L
  const values = [];
  const fx = { head: [], total: [], names: [], body: [], off: [], money: [], hours: [], block: [] };
  const minutes = s => toMinutes(s.end) - toMinutes(s.start);

  keys.forEach(ws => {
    const days = weekDates(ws);
    const list = weeks.get(ws);
    const r0 = values.length + 1;
    const a = dParts(days[0]), b = dParts(days[6]);
    const label = a.m === b.m ? `${a.d}~${b.d}/${b.m}` : `${a.d}/${a.m}~${b.d}/${b.m}`;
    values.push([label].concat(days.map(d => `${EN[dowOf(d)]} ${dParts(d).d}`), ['Total', '', '現金薪資', '轉帳薪資']));

    const dayStore = days.map(() => ({}));
    let tMin = 0, tCash = 0, tTr = 0;
    names.forEach((n, k) => {
      const p = info.get(n) || {};
      const row = [n];
      let min = 0;
      days.forEach((d, i) => {
        const mine = list.filter(s => s.name === n && s.date === d);
        if (mine.some(s => s.off) && !mine.some(s => !s.off)) {
          row.push('off');
          fx.off.push(`${col(2 + i)}${r0 + 1 + k}`);
          return;
        }
        const work = mine.filter(s => !s.off).sort((x, y) => toMinutes(x.start) - toMinutes(y.start));
        row.push(work.map(s => `${letters[s.store] || (s.store ? s.store : '')}${t12(s.start)}-${t12(s.end)}`).join(' '));
        work.forEach(s => {
          const m = minutes(s);
          min += m;
          const key = s.store || '—';
          dayStore[i][key] = (dayStore[i][key] || 0) + m;
        });
      });
      const cash = p.rateCash ? Math.round(min / 60 * p.rateCash) : 0;
      const tr = p.rateTransfer ? Math.round(min / 60 * p.rateTransfer) : 0;
      tMin += min; tCash += cash; tTr += tr;
      row.push(min ? round2(min / 60) : '', '', cash || '', tr || '');
      values.push(row);
    });

    const total = ['Total'];
    days.forEach((d, i) => {
      const parts = stores.filter(c => dayStore[i][c]).map(c => `${c} ${round2(dayStore[i][c] / 60)}`);
      Object.keys(dayStore[i]).filter(c => !stores.includes(c)).forEach(c => parts.push(`${c === '—' ? '未分店' : c} ${round2(dayStore[i][c] / 60)}`));
      total.push(parts.join(' '));
    });
    total.push(tMin ? round2(tMin / 60) : '', '', tCash || '', tTr || '');
    values.push(total);

    const rEnd = values.length;
    fx.head.push(`A${r0}:I${r0}`, `K${r0}:L${r0}`);
    fx.total.push(`A${rEnd}:I${rEnd}`, `K${rEnd}:L${rEnd}`);
    if (rEnd - 1 > r0) {
      fx.names.push(`A${r0 + 1}:A${rEnd - 1}`);
      fx.body.push(`B${r0 + 1}:I${rEnd - 1}`);
      fx.money.push(`K${r0 + 1}:L${rEnd}`);
    }
    fx.block.push(`A${r0}:I${rEnd}`, `K${r0}:L${rEnd}`);
  });

  let sheet = ss.getSheetByName(VIEW_SHEET);
  if (!sheet) sheet = ss.insertSheet(VIEW_SHEET);
  sheet.clear();
  if (!values.length) {
    sheet.getRange(1, 1).setValue('還沒有排班資料');
    return;
  }
  if (sheet.getMaxRows() < values.length) sheet.insertRowsAfter(sheet.getMaxRows(), values.length - sheet.getMaxRows());
  if (sheet.getMaxColumns() < W) sheet.insertColumnsAfter(sheet.getMaxColumns(), W - sheet.getMaxColumns());
  const all = sheet.getRange(1, 1, values.length, W);
  all.setNumberFormat('@').setValues(values.map(r => r.map(v => (typeof v === 'number' ? v : String(v)))));
  all.setVerticalAlignment('middle').setHorizontalAlignment('center').setFontSize(10).setWrap(true);

  const RL = a => sheet.getRangeList(a);
  RL(fx.head).setFontWeight('bold').setBackground('#93c47d');
  RL(fx.total).setFontWeight('bold').setBackground('#f1c232');
  if (fx.names.length) {
    RL(fx.names).setBackground('#d9ead3').setHorizontalAlignment('left');
    RL(fx.money).setNumberFormat('#,##0');
  }
  if (fx.off.length) RL(fx.off).setFontColor('#cc0000');
  RL(fx.block).setBorder(true, true, true, true, true, true, '#b7b7b7', SpreadsheetApp.BorderStyle.SOLID);

  sheet.setColumnWidth(1, 84);
  for (let c = 2; c <= 8; c++) sheet.setColumnWidth(c, 118);
  sheet.setColumnWidth(9, 60);
  sheet.setColumnWidth(10, 14);
  sheet.setColumnWidth(11, 80);
  sheet.setColumnWidth(12, 80);
}

function col(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// ===================== 材料支出 =====================

const EXPENSE_SHEET = '支出';
// 前 9 欄是原本的格式；後 4 欄是超市快選加的（店家、單價、數量、備註），舊資料留空
const EXPENSE_HEADERS = ['日期', '項目', '金額', '付款方式', '填寫人', '記錄時間', 'ID', '分類', '店', '店家', '單價', '數量', '備註'];
const EXPENSE_CATS = ['Ingredients', 'Packaging', 'Equipment']; // 預設分類，使用者可以再新增
const CAT_SHEET = '支出分類'; // 一列一個分類，App 的下拉選單照這裡的順序
const CAT_RENAME = { '材料': 'Ingredients', '食材': 'Ingredients', '包材': 'Packaging', '設備': 'Equipment' }; // 分類一律用英文

function getExpenseSheet(ss, create) {
  const s = ss.getSheetByName(EXPENSE_SHEET);
  if (s) {
    // 舊版的支出分頁補上「分類」欄
    if (s.getRange(1, 8).getValue() === '') s.getRange(1, 8).setValue('分類').setFontWeight('bold');
    if (s.getRange(1, 9).getValue() === '') s.getRange(1, 9).setValue('店').setFontWeight('bold');
    if (s.getMaxColumns() < 13) s.insertColumnsAfter(s.getMaxColumns(), 13 - s.getMaxColumns());
    if (s.getRange(1, 10).getValue() === '') {
      s.getRange(1, 10, 1, 4).setValues([['店家', '單價', '數量', '備註']]).setFontWeight('bold').setBackground('#eef2f7');
    }
    return s;
  }
  if (!create) return null;
  const sh = getTableSheet(ss, EXPENSE_SHEET, EXPENSE_HEADERS, [1, 7]);
  sh.setColumnWidth(2, 180);
  return sh;
}

function expenseRows(sheet) {
  return readRows(sheet, EXPENSE_HEADERS.length).map((r, i) => ({
    row: i + 2, date: fmtDate(r[0]), item: String(r[1]), amount: toNum(r[2]),
    pay: String(r[3]), name: String(r[4]), id: String(r[6]), cat: String(r[7] || ''), store: String(r[8] || ''),
    shop: String(r[9] || ''), price: r[10] === '' ? '' : toNum(r[10]), qty: r[11] === '' ? '' : toNum(r[11]), note: String(r[12] || ''),
    at: r[5] instanceof Date ? r[5].getTime() : 0
  }));
}

// 支出分類：放在「支出分類」分頁，一列一個，在試算表改名、刪除、排序都可以
function getCatSheet(ss) {
  let sh = ss.getSheetByName(CAT_SHEET);
  if (sh) return sh;
  // 第一次：把原本存在指令碼屬性的分類搬過來（材料、設備改成英文），支出明細裡的分類也一起改
  // （兩個請求同時第一次進來時，後到的那個 insertSheet 會失敗，就直接用已經建好的）
  {
    let old = null;
    try { old = JSON.parse(PropertiesService.getScriptProperties().getProperty('expenseCats') || 'null'); } catch (e) {}
    const cats = [];
    (Array.isArray(old) && old.length ? old : EXPENSE_CATS).forEach(c => {
      const n = CAT_RENAME[c] || String(c);
      if (n && cats.indexOf(n) < 0) cats.push(n);
    });
    try { sh = ss.insertSheet(CAT_SHEET); } catch (e) { return ss.getSheetByName(CAT_SHEET); }
    sh.getRange(1, 1).setValue('分類').setFontWeight('bold').setBackground('#eef2f7');
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 180);
    sh.getRange(1, 1, sh.getMaxRows(), 1).setNumberFormat('@');
    if (cats.length) sh.getRange(2, 1, cats.length, 1).setValues(cats.map(c => [c]));
    const ex = getExpenseSheet(ss, false);
    if (ex && ex.getLastRow() > 1) {
      const rg = ex.getRange(2, 8, ex.getLastRow() - 1, 1);
      const vals = rg.getValues();
      if (vals.some(r => CAT_RENAME[r[0]])) rg.setValues(vals.map(r => [CAT_RENAME[r[0]] || r[0]]));
    }
    return sh;
  }
}

function expenseCats() {
  const sh = getCatSheet(SpreadsheetApp.getActiveSpreadsheet());
  const n = sh.getLastRow() - 1;
  const cats = [];
  if (n > 0) sh.getRange(2, 1, n, 1).getDisplayValues().forEach(r => {
    const c = String(r[0]).trim();
    if (c && cats.indexOf(c) < 0) cats.push(c);
  });
  return cats.length ? cats : EXPENSE_CATS.slice();
}

function expenseAddCat(data) {
  const name = String(data.cat || '').trim().slice(0, 20); // data.name 是填寫人，不能用
  if (!name) throw new Error('Enter a category name');
  const cats = expenseCats();
  if (cats.indexOf(name) < 0) {
    getCatSheet(SpreadsheetApp.getActiveSpreadsheet()).appendRow([safe(name)]);
    cats.push(name);
  }
  return { ok: true, cats };
}

// 某一天的支出明細
function expenseList(data) {
  const date = String(data.date || '');
  parseDay(date);
  const sheet = getExpenseSheet(SpreadsheetApp.getActiveSpreadsheet(), false);
  const items = sheet ? expenseRows(sheet).filter(x => x.date === date).map(({ row, ...x }) => x) : [];
  return { ok: true, items, total: items.reduce((a, x) => a + x.amount, 0), cats: expenseCats() };
}

// 一段期間的支出（支出分頁用），依日期排序
function expenseRange(data) {
  const from = String(data.from || ''), to = String(data.to || '');
  parseDay(from);
  parseDay(to);
  const sheet = getExpenseSheet(SpreadsheetApp.getActiveSpreadsheet(), false);
  const items = sheet
    ? expenseRows(sheet).filter(x => x.date >= from && x.date <= to).map(({ row, ...x }) => x)
    : [];
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { ok: true, items, total: items.reduce((a, x) => a + x.amount, 0), cats: expenseCats() };
}

function expenseAdd(data) {
  const date = String(data.date || '');
  parseDay(date);
  const item = String(data.item || '').trim().slice(0, 60);
  // 有單價、數量就用單價 × 數量；沒有就用直接填的金額
  const hasPQ = data.price !== undefined && data.price !== '' && data.qty !== undefined && data.qty !== '';
  const price = hasPQ ? Number(data.price) : '', qty = hasPQ ? Number(data.qty) : '';
  if (hasPQ && (!isFinite(price) || price < 0 || !isFinite(qty) || qty <= 0)) throw new Error('Check the price and quantity');
  const amount = hasPQ ? Math.round(price * qty * 100) / 100 : Number(data.amount);
  if (!item) throw new Error('Enter an item');
  if (!isFinite(amount) || amount <= 0) throw new Error('Amount must be more than 0');
  const pay = ['現金', '刷卡', '轉帳'].indexOf(data.pay) >= 0 ? data.pay : '現金';
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getExpenseSheet(ss, true);
  const id = Utilities.getUuid().slice(0, 8);
  const raw = String(data.cat || '').trim().slice(0, 20);
  const cat = CAT_RENAME[raw] || raw; // 舊畫面還留著中文分類時，照樣存成英文
  const store = String(data.store || '').trim().slice(0, 20); // 空白＝共用
  const shop = String(data.shop || '').trim().slice(0, 30);
  const note = String(data.note || '').trim().slice(0, 80);
  sheet.appendRow([date, safe(item), amount, pay, safe(String(data.name || '')), new Date(), id, safe(cat), safe(store),
    safe(shop), hasPQ ? Math.round(price * 100) / 100 : '', hasPQ ? qty : '', safe(note)]);
  return expenseList({ date });
}

// ===================== 超市快選：品項清單（輸入品項時的建議） =====================
const ITEM_SHEET = '品項';
const ITEM_HEADERS = ['品項名稱', '大類', '預設單價'];
const ITEM_SEED = [
  ['Milk 2L', 'Ingredients', 3.1], ['Milk 3L', 'Ingredients', 4.5], ['White Sugar 2kg', 'Ingredients', 2.85], ['White Sugar 3kg', 'Ingredients', 4.25],
  ['Self Raising Flour 1kg', 'Ingredients', 1.4], ['Unsalted Butter 500g', 'Ingredients', 6.4], ['Yakult 10pk', 'Ingredients', 7.7], ['Cleaning Supplies', 'Packaging', '']
];
const SHOP_SHEET = '店家'; // 一列一個店家，App 的店家選單照這裡的順序
const SHOP_SEED = ['Coles', 'Woolworths'];

function getShopSheet(ss) {
  let sh = ss.getSheetByName(SHOP_SHEET);
  if (sh) return sh;
  try { sh = ss.insertSheet(SHOP_SHEET); } catch (e) { return ss.getSheetByName(SHOP_SHEET); }
  sh.getRange(1, 1).setValue('店家').setFontWeight('bold').setBackground('#eef2f7');
  sh.setFrozenRows(1);
  sh.setColumnWidth(1, 180);
  sh.getRange(1, 1, sh.getMaxRows(), 1).setNumberFormat('@');
  sh.getRange(2, 1, SHOP_SEED.length, 1).setValues(SHOP_SEED.map(x => [x]));
  return sh;
}

function shopList() {
  const sh = getShopSheet(SpreadsheetApp.getActiveSpreadsheet());
  const n = sh.getLastRow() - 1, out = [];
  if (n > 0) sh.getRange(2, 1, n, 1).getDisplayValues().forEach(r => {
    const v = String(r[0]).trim();
    if (v && out.indexOf(v) < 0) out.push(v);
  });
  return out;
}

function expenseAddShop(data) {
  const name = String(data.shop || '').trim().slice(0, 30);
  if (!name) throw new Error('Enter a shop name');
  const shops = shopList();
  if (shops.map(s => s.toLowerCase()).indexOf(name.toLowerCase()) < 0) {
    getShopSheet(SpreadsheetApp.getActiveSpreadsheet()).appendRow([safe(name)]);
    shops.push(name);
  }
  return { ok: true, shops };
}

function getItemSheet(ss) {
  let sh = ss.getSheetByName(ITEM_SHEET);
  if (sh) return sh;
  // 第一次用：建立「品項」分頁並放入試用品項（兩個請求同時建立時，後到的直接用已建好的）
  try { sh = ss.insertSheet(ITEM_SHEET); } catch (e) { return ss.getSheetByName(ITEM_SHEET); }
  sh.getRange(1, 1, 1, 3).setValues([ITEM_HEADERS]).setFontWeight('bold').setBackground('#eef2f7');
  sh.setFrozenRows(1);
  sh.setColumnWidth(1, 200);
  sh.getRange(1, 1, sh.getMaxRows(), 2).setNumberFormat('@');
  sh.getRange(2, 1, ITEM_SEED.length, 3).setValues(ITEM_SEED);
  // 試用品項用到的分類（Packaging）也加進「支出分類」
  const cats = expenseCats(), cs = getCatSheet(ss);
  ITEM_SEED.forEach(r => { if (cats.indexOf(r[1]) < 0) { cats.push(r[1]); cs.appendRow([r[1]]); } });
  return sh;
}

// 品項清單＋每個品項上次記錄的單價＋可選的大類
function itemList() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getItemSheet(ss);
  const n = sh.getLastRow() - 1;
  const items = [];
  if (n > 0) sh.getRange(2, 1, n, 3).getValues().forEach(r => {
    const name = String(r[0]).trim();
    if (!name || items.some(x => x.name === name)) return;
    const p = r[2] === '' || r[2] === null ? '' : Number(r[2]);
    const c = String(r[1] || '').trim();
    items.push({ name, cat: CAT_RENAME[c] || c, price: isFinite(p) ? p : '' });
  });
  // 從支出紀錄找每個品項上次的單價、上次的分類（日期最新，同一天看記錄時間）
  const newer = (x, cur) => !cur || x.date > cur.date || (x.date === cur.date && x.at >= cur.at);
  const lastPrice = {}, lastCat = {};
  const ex = getExpenseSheet(ss, false);
  if (ex) expenseRows(ex).forEach(x => {
    const k = String(x.item || '').trim();
    if (!k) return;
    if (x.price !== '' && newer(x, lastPrice[k])) lastPrice[k] = { price: x.price, date: x.date, at: x.at };
    if (x.cat && newer(x, lastCat[k])) lastCat[k] = { cat: x.cat, date: x.date, at: x.at };
  });
  items.forEach(x => {
    if (lastPrice[x.name]) { x.last = lastPrice[x.name].price; x.lastDate = lastPrice[x.name].date; }
    if (!x.cat && lastCat[x.name]) x.cat = lastCat[x.name].cat; // 品項分頁沒填大類：用上次記帳的分類
  });
  // 不在「品項」分頁、但記過帳的品項也列進來（自己打字新增的），最近記過的排前面
  const extra = Object.keys(lastCat).concat(Object.keys(lastPrice))
    .filter((k, i, a) => a.indexOf(k) === i && !items.some(x => x.name === k))
    .map(k => {
      const p = lastPrice[k], c = lastCat[k];
      const o = { name: k, cat: c ? c.cat : '', price: '', fromHistory: true };
      if (p) { o.last = p.price; o.lastDate = p.date; }
      o._d = [p && p.date, c && c.date].filter(Boolean).sort().pop() || '';
      return o;
    })
    .sort((a, b) => (a._d < b._d ? 1 : a._d > b._d ? -1 : 0));
  extra.forEach(o => { delete o._d; items.push(o); });
  const cats = expenseCats().slice();
  items.forEach(x => { if (x.cat && cats.indexOf(x.cat) < 0) cats.push(x.cat); });
  return { ok: true, items, cats, shops: shopList() };
}

function expenseDelete(data) {
  const id = String(data.id || '');
  const sheet = getExpenseSheet(SpreadsheetApp.getActiveSpreadsheet(), false);
  const hit = sheet && expenseRows(sheet).find(x => x.id === id);
  if (!hit) throw new Error('找不到這筆支出，可能已經刪掉了');
  sheet.deleteRow(hit.row);
  return expenseList({ date: hit.date });
}

// ===================== 全部裝置共用的設定：隱藏哪些分頁 =====================
function appHidden() {
  try { const v = JSON.parse(PropertiesService.getScriptProperties().getProperty('hiddenTabs') || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function appGet(data) {
  return { ok: true, hidden: appHidden(), admin: String(data.token || '') === TOKEN };
}
function appSetHidden(data) {
  const hidden = (Array.isArray(data.hidden) ? data.hidden : []).map(String).filter(x => /^[a-z]+$/.test(x)).slice(0, 20);
  PropertiesService.getScriptProperties().setProperty('hiddenTabs', JSON.stringify(hidden));
  return { ok: true, hidden, admin: true };
}

// ===================== 發薪紀錄 =====================
// 一筆一列：哪天、發給誰、現金／轉帳／Super／Annual、多少、哪間店。
// 每次新增或刪除後，把這天這間店的現金合計寫回月份表的 Wage 欄，明細也同步各方式的合計。

const PAY_SHEET = '發薪紀錄';
const PAY_HEADERS = ['日期', '員工', '方式', '金額', '店', '備註', '填寫人', '記錄時間', 'ID'];
const PAY_METHODS = ['Cash', 'Transfer', 'Super', 'Annual'];
const PAY_DETAIL = { 'Cash': '現金薪資', 'Transfer': '轉帳薪資', 'Super': 'Super', 'Annual': 'Annual' };
const PAY_ALIAS = { '現金': 'Cash', '轉帳': 'Transfer', 'EFT': 'Transfer' }; // 舊的寫法
const payMethod = v => PAY_ALIAS[String(v)] || String(v);

function getPaySheet(ss, create) {
  const s = ss.getSheetByName(PAY_SHEET);
  if (s || !create) return s;
  const sh = getTableSheet(ss, PAY_SHEET, PAY_HEADERS, [1, 9]);
  sh.setColumnWidth(6, 180);
  return sh;
}

function payRows(sheet) {
  return readRows(sheet, PAY_HEADERS.length).map((r, i) => ({
    row: i + 2, date: fmtDate(r[0]), staff: String(r[1]), method: payMethod(r[2]), amount: toNum(r[3]),
    store: storeName(r[4]), note: String(r[5] || ''), by: String(r[6] || ''), id: String(r[8]),
    at: r[7] instanceof Date ? r[7].getTime() : 0
  })).filter(x => x.date && x.id);
}
// 依日期、再依第一次記錄的時間排（更新過的人維持原本的位置）
const payOrder = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.at - b.at) || (a.row - b.row));

const payTotals = items => {
  const t = { total: 0 };
  PAY_METHODS.forEach(m => (t[m] = 0));
  items.forEach(x => { t[x.method] = (t[x.method] || 0) + x.amount; t.total += x.amount; });
  return t;
};

// 某一天某間店的發薪紀錄
function payList(data) {
  const date = String(data.date || '');
  parseDay(date);
  const store = storeName(data.store);
  const sheet = getPaySheet(SpreadsheetApp.getActiveSpreadsheet(), false);
  const items = sheet ? payRows(sheet).filter(x => x.date === date && x.store === store).sort(payOrder).map(({ row, at, ...x }) => x) : [];
  return { ok: true, items, totals: payTotals(items) };
}

// 一段期間（之後的人員／月份統計用）
function payRange(data) {
  const from = String(data.from || ''), to = String(data.to || '');
  parseDay(from); parseDay(to);
  const sheet = getPaySheet(SpreadsheetApp.getActiveSpreadsheet(), false);
  let items = sheet ? payRows(sheet).filter(x => x.date >= from && x.date <= to).sort(payOrder).map(({ row, at, ...x }) => x) : [];
  if (data.store) items = items.filter(x => x.store === storeName(data.store));
  if (data.staff) items = items.filter(x => x.staff === String(data.staff));
  return { ok: true, items, totals: payTotals(items) };
}

// 把這天這間店的合計寫回月份表 Wage 欄（現金）和營業額明細
function paySync(ss, date, store) {
  const items = payList({ date, store }).items;
  const t = payTotals(items);
  const fields = {};
  PAY_METHODS.forEach(m => (fields[PAY_DETAIL[m]] = t[m] || ''));
  if (items.length || findDetail(ss, date, store)) {
    upsertDetail(ss, date, store, fields);
    reportUpdate(ss, store, date);
  }
}

// 一次送出一個人的多種方式：amounts = { Cash: 175, Transfer: 0, Super: 20, Annual: 0 }，有填的各記一列
// replace：先刪掉這個人這天這間店原本的紀錄（更新），四格全 0 就等於刪除
function payAdd(data) {
  const date = String(data.date || '');
  parseDay(date);
  const staff = String(data.staff || '').trim().slice(0, 30); // data.name 是填寫人，不能用
  if (!staff) throw new Error('請選員工');
  const raw = data.amounts || { [payMethod(data.method || 'Cash')]: data.amount };
  const amounts = {};
  Object.keys(raw).forEach(k => (amounts[payMethod(k)] = raw[k]));
  const list = PAY_METHODS.map(m => [m, Number(amounts[m] || 0)]);
  if (list.some(x => !isFinite(x[1]) || x[1] < 0)) throw new Error('金額要是 0 以上的數字');
  const todo = list.filter(x => x[1] > 0);
  if (!todo.length && !data.replace) throw new Error('請至少填一個金額');
  const store = storeName(data.store);
  const note = String(data.note || '').trim().slice(0, 80);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getPaySheet(ss, true);
  const by = String(data.name || '');
  const now = new Date();
  let old = [], first = now;
  if (data.replace) {
    old = payRows(sheet).filter(x => x.date === date && x.store === store && x.staff === staff);
    // 記錄時間沿用第一次新增的時間，列表才會維持原本的順序
    old.forEach(h => { if (h.at && h.at < first.getTime()) first = new Date(h.at); });
    old.slice().sort((a, b) => b.row - a.row).forEach(h => sheet.deleteRow(h.row));
  }
  todo.forEach(([m, a]) => sheet.appendRow([date, safe(staff), m, Math.round(a * 100) / 100, store, safe(note), safe(by), first, Utilities.getUuid().slice(0, 8)]));
  paySync(ss, date, store);
  const cash = todo.filter(x => x[0] === 'Cash').reduce((s, x) => s + x[1], 0);
  getLogSheet(ss).appendRow([now, safe(by), date, `${old.length ? '更新' : '新增'}薪資（${store}）`, '', '', '', cash || '', '',
    PAY_SHEET, old.length ? old.map(h => `${h.method} ${h.amount}`).join('、') : '',
    `${safe(staff)} ` + (todo.map(x => `${x[0]} ${x[1]}`).join('、') || '全部刪除') + (note ? '｜' + safe(note) : ''), '']);
  return payList({ date, store });
}

// 刪除一筆或多筆（ids：同一個人同一天的幾筆一起刪）
function payDelete(data) {
  const ids = (Array.isArray(data.ids) ? data.ids : [data.id]).map(String).filter(Boolean);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getPaySheet(ss, false);
  const hits = sheet ? payRows(sheet).filter(x => ids.indexOf(x.id) >= 0) : [];
  if (!hits.length) throw new Error('找不到這筆薪資，可能已經刪掉了');
  hits.slice().sort((a, b) => b.row - a.row).forEach(h => sheet.deleteRow(h.row));
  const done = {};
  hits.forEach(h => { const k = h.date + '|' + h.store; if (!done[k]) { done[k] = 1; paySync(ss, h.date, h.store); } });
  getLogSheet(ss).appendRow([new Date(), safe(String(data.name || '')), hits[0].date, `刪除薪資（${hits[0].store}）`, '', '', '', '', '',
    PAY_SHEET, '', hits.map(h => `${h.staff} ${h.method} ${h.amount}`).join('、'), '']);
  return payList({ date: hits[0].date, store: hits[0].store });
}

// ===================== 租屋（澳洲三間套房） =====================
// 三張獨立的表，不和店的帳混在一起：房間、租約（一列一段租期）、紀錄（收款和支出）
const RENT_ROOM_SHEET = '租屋房間';
const RENT_ROOM_HEADERS = ['代號', '名稱', '排序'];
const RENT_LEASE_SHEET = '租屋租約';
const RENT_LEASE_HEADERS = ['ID', '房間', '房客', '入住日', '退租日', '週租金', '押金', '起算已繳到日', '備註', '更新時間'];
const RENT_REC_SHEET = '租屋紀錄';
const RENT_REC_HEADERS = ['ID', '日期', '房間', '類型', '金額', '付款方式', '分類', '備註', '填寫人', '記錄時間'];
const RENT_CAT_SHEET = '租屋支出分類';
const RENT_CAT_SEED = ['Repairs', 'Cleaning', 'Utilities', 'Strata', 'Insurance', 'Other'];
const RENT_PAYS = ['Cash', 'Transfer'];
const RENT_SHARED = '共用';

function rentSheet(ss, name, headers, textCols, seed) {
  let sh = ss.getSheetByName(name);
  if (sh) return sh;
  try { sh = ss.insertSheet(name); } catch (e) { return ss.getSheetByName(name); }
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#eef2f7');
  sh.setFrozenRows(1);
  (textCols || []).forEach(c => sh.getRange(1, c, sh.getMaxRows(), 1).setNumberFormat('@'));
  if (seed && seed.length) sh.getRange(2, 1, seed.length, seed[0].length).setValues(seed);
  return sh;
}
const rentRoomSheet = ss => rentSheet(ss, RENT_ROOM_SHEET, RENT_ROOM_HEADERS, [1, 2], [['A', 'A', 1], ['B', 'B', 2], ['C', 'C', 3]]);
const rentLeaseSheet = ss => rentSheet(ss, RENT_LEASE_SHEET, RENT_LEASE_HEADERS, [1, 2, 3, 4, 5, 8, 9]);
const rentRecSheet = ss => rentSheet(ss, RENT_REC_SHEET, RENT_REC_HEADERS, [1, 2, 3, 4, 6, 7, 8]);
const rentCatSheet = ss => rentSheet(ss, RENT_CAT_SHEET, ['分類'], [1], RENT_CAT_SEED.map(c => [c]));
const optDay = v => { const s = fmtDate(v); return s || ''; };
const rentNum = v => (v === '' || v === null || v === undefined || !isFinite(Number(v)) ? '' : Number(v));

function rentRooms(ss) {
  return readRows(rentRoomSheet(ss), 3).map(r => ({ code: String(r[0]).trim(), name: String(r[1] || r[0]).trim(), order: Number(r[2]) || 99 }))
    .filter(r => r.code).sort((a, b) => a.order - b.order);
}
function rentLeases(ss) {
  return readRows(rentLeaseSheet(ss), RENT_LEASE_HEADERS.length).map((r, i) => ({
    row: i + 2, id: String(r[0]), room: String(r[1]), tenant: String(r[2] || ''), start: optDay(r[3]), end: optDay(r[4]),
    rent: rentNum(r[5]), bond: rentNum(r[6]), paidFrom: optDay(r[7]), note: String(r[8] || '')
  })).filter(x => x.id && x.room);
}
function rentRecords(ss) {
  return readRows(rentRecSheet(ss), RENT_REC_HEADERS.length).map((r, i) => ({
    row: i + 2, id: String(r[0]), date: optDay(r[1]), room: String(r[2]), type: String(r[3]) === '支出' ? 'expense' : 'income',
    amount: toNum(r[4]), pay: String(r[5] || ''), cat: String(r[6] || ''), note: String(r[7] || ''), by: String(r[8] || '')
  })).filter(x => x.id && x.date);
}
function rentCats(ss) {
  const sh = rentCatSheet(ss), n = sh.getLastRow() - 1, out = [];
  if (n > 0) sh.getRange(2, 1, n, 1).getDisplayValues().forEach(r => { const c = String(r[0]).trim(); if (c && out.indexOf(c) < 0) out.push(c); });
  return out.length ? out : RENT_CAT_SEED.slice();
}

// 一次給整頁要的資料（三間房的量很小），計算在畫面做
function rentGet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const strip = a => a.map(({ row, ...x }) => x);
  return { ok: true, rooms: rentRooms(ss), leases: strip(rentLeases(ss)), records: strip(rentRecords(ss)), cats: rentCats(ss), shared: RENT_SHARED };
}

function rentRoomCode(ss, v) {
  const s = String(v || '').trim();
  if (s === RENT_SHARED) return s;
  if (!rentRooms(ss).some(r => r.code === s)) throw new Error('Unknown room');
  return s;
}

function rentAdd(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const date = String(data.date || ''); parseDay(date);
  const room = rentRoomCode(ss, data.room);
  const type = data.type === 'expense' ? '支出' : '收款';
  const amount = Number(data.amount);
  if (!isFinite(amount) || amount <= 0) throw new Error('Amount must be more than 0');
  if (type === '收款' && room === RENT_SHARED) throw new Error('Pick a room for payments');
  const pay = RENT_PAYS.indexOf(data.pay) >= 0 ? data.pay : 'Transfer';
  const cat = type === '支出' ? String(data.cat || '').trim().slice(0, 20) : '';
  if (cat && rentCats(ss).indexOf(cat) < 0) rentCatSheet(ss).appendRow([safe(cat)]);
  const id = Utilities.getUuid().slice(0, 8);
  rentRecSheet(ss).appendRow([id, date, room, type, Math.round(amount * 100) / 100, pay, safe(cat), safe(String(data.note || '').trim().slice(0, 100)), safe(String(data.name || '')), new Date()]);
  return rentGet();
}

function rentDelete(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const hit = rentRecords(ss).find(x => x.id === String(data.id || ''));
  if (!hit) throw new Error('Record not found');
  rentRecSheet(ss).deleteRow(hit.row);
  return rentGet();
}

// 新增或修改一段租約（id 空白＝新增）
function rentLeaseSave(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const room = rentRoomCode(ss, data.room);
  if (room === RENT_SHARED) throw new Error('Pick a room');
  const tenant = String(data.tenant || '').trim().slice(0, 40);
  if (!tenant) throw new Error('Enter the tenant name');
  const start = String(data.start || ''); parseDay(start);
  const end = String(data.end || ''); if (end) { parseDay(end); if (end < start) throw new Error('Move-out is before move-in'); }
  const rent = Number(data.rent);
  if (!isFinite(rent) || rent <= 0) throw new Error('Weekly rent must be more than 0');
  const bond = data.bond === '' || data.bond == null ? '' : Number(data.bond);
  const paidFrom = String(data.paidFrom || ''); if (paidFrom) parseDay(paidFrom);
  const row = [room, safe(tenant), start, end, Math.round(rent * 100) / 100, bond === '' || !isFinite(bond) ? '' : bond, paidFrom, safe(String(data.note || '').trim().slice(0, 100)), new Date()];
  const sh = rentLeaseSheet(ss);
  const id = String(data.id || '');
  if (id) {
    const hit = rentLeases(ss).find(x => x.id === id);
    if (!hit) throw new Error('Lease not found');
    sh.getRange(hit.row, 2, 1, row.length).setValues([row]);
  } else {
    sh.appendRow([Utilities.getUuid().slice(0, 8)].concat(row));
  }
  return rentGet();
}

// 調租金：舊的那段在生效日前一天結束，同一位房客從生效日起一段新的
function rentChange(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const hit = rentLeases(ss).find(x => x.id === String(data.id || ''));
  if (!hit) throw new Error('Lease not found');
  const from = String(data.from || ''); const d = parseDay(from);
  if (from <= hit.start) throw new Error('New rent must start after move-in');
  const rent = Number(data.rent);
  if (!isFinite(rent) || rent <= 0) throw new Error('Weekly rent must be more than 0');
  const prev = new Date(d.getTime() - 86400000);
  const prevDay = Utilities.formatDate(prev, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const sh = rentLeaseSheet(ss);
  sh.getRange(hit.row, 5).setValue(prevDay);
  sh.getRange(hit.row, 10).setValue(new Date());
  sh.appendRow([Utilities.getUuid().slice(0, 8), hit.room, hit.tenant, from, hit.end, Math.round(rent * 100) / 100, hit.bond, '', hit.note, new Date()]);
  return rentGet();
}

function rentLeaseDelete(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const hit = rentLeases(ss).find(x => x.id === String(data.id || ''));
  if (!hit) throw new Error('Lease not found');
  rentLeaseSheet(ss).deleteRow(hit.row);
  return rentGet();
}

function rentRoomRename(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const code = rentRoomCode(ss, data.code);
  const name = String(data.roomName || '').trim().slice(0, 30);
  if (!name) throw new Error('Enter a name');
  const sh = rentRoomSheet(ss);
  const rows = readRows(sh, 3);
  const i = rows.findIndex(r => String(r[0]).trim() === code);
  sh.getRange(i + 2, 2).setValue(safe(name));
  return rentGet();
}

function rentAddCat(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const name = String(data.cat || '').trim().slice(0, 20);
  if (!name) throw new Error('Enter a category name');
  if (rentCats(ss).indexOf(name) < 0) rentCatSheet(ss).appendRow([safe(name)]);
  return rentGet();
}

// ===================== 房貸（澳洲借款） =====================
// 全部用澳幣。本金固定攤還：每期本金 861.26，利息＝上期餘額 × 年利率 ÷ 12，年利率＝央行基準利率 + 1%。
// 多繳的部分全部提前還本金，每期本金不變，讓還款提早結束。

const LOAN = { principal: 310053.04, start: '2024-01-24', months: 360, monthly: 861.26, margin: 0.01, firstDue: '2024-03' };
const LOAN_SHEET = '房貸繳款';
const LOAN_HEADERS = ['期數', '繳款日期', '金額', '狀態', '年利率', '利息', '本金', '提前還本', '餘額', '來源', '備註', '記錄時間'];
const RBA_SHEET = '央行利率';
const RBA_HEADERS = ['生效日', '基準利率', '來源', '更新時間'];
const DEP_SHEET = '暫存利率';
const DEP_HEADERS = ['生效日', '年利率', '記錄時間'];
const DEP_REF_RATE = 0.053; // 抓不到央行定存平均利率時的參考值（原表寫 5.3%）

// 第 1～32 期照原表保留，不重算（第 28～32 期為暫存）
const LOAN_HISTORY = [
  [1, '2024-03-15', 2248.0, 309187.85, '已繳'],
  [2, '2024-04-15', 2244.0, 308322.31, '已繳'],
  [3, '2024-05-15', 2240.0, 307456.92, '已繳'],
  [4, '2024-06-17', 2236.0, 306591.66, '已繳'],
  [5, '2024-07-15', 2232.0, 305726.47, '已繳'],
  [6, '2024-08-02', 3000.0, 304089.5, '已繳'],
  [7, '2024-09-03', 3000.0, 302445.24, '已繳'],
  [8, '2024-10-02', 3000.0, 300793.64, '已繳'],
  [9, '2024-11-01', 3000.0, 299134.68, '已繳'],
  [10, '2024-12-12', 2209.0, 298259.32, '已繳'],
  [11, '2025-01-15', 2205.0, 297384.06, '已繳'],
  [12, '2025-02-12', 2250.0, 296459.89, '已繳'],
  [13, '2025-03-14', 2187.0, 295594.61, '已繳'],
  [14, '2025-04-15', 2183.0, 294729.42, '已繳'],
  [15, '2025-05-16', 2179.0, 293864.24, '已繳'],
  [16, '2025-06-11', 2175.0, 292999.05, '已繳'],
  [17, '2025-07-15', 2171.0, 292133.86, '已繳'],
  [18, '2025-08-13', 2168.0, 291268.29, '已繳'],
  [19, '2025-09-15', 2164.0, 290403.1, '已繳'],
  [20, '2025-10-16', 2160.0, 289537.82, '已繳'],
  [21, '2025-11-30', 2165.0, 288672.63, '已繳'],
  [22, '2025-12-15', 2152.0, 287807.44, '已繳'],
  [23, '2026-01-15', 2148.0, 286942.25, '已繳'],
  [24, '2026-02-11', 2144.0, 286077.06, '已繳'],
  [25, '2026-03-18', 2141.0, 285211.88, '已繳'],
  [26, '2026-04-14', 2137.0, 284346.69, '已繳'],
  [27, '2026-05-01', 2133.0, 283481.5, '已繳'],
  [28, '2026-06-01', 2129.04, 282616.31, '暫存'],
  [29, '2026-07-01', 2125.19, 281751.12, '暫存'],
  [30, '2026-08-01', 2121.33, 280885.94, '暫存'],
  [31, '2026-09-01', 2117.47, 280020.75, '暫存'],
  [32, '2026-10-01', 2113.61, 279155.56, '暫存']
];

// 澳洲央行基準利率變動（抓不到網路時用這份）
const RBA_SEED = [
  ['2023-11-08', 0.0435], ['2025-02-19', 0.041], ['2025-05-21', 0.0385], ['2025-08-13', 0.036],
  ['2026-02-04', 0.0385], ['2026-03-18', 0.041], ['2026-05-06', 0.0435], ['2026-09-30', 0.046], ['2026-11-04', 0.0485]
];

const r2 = n => Math.round(n * 100) / 100;
function todayYmd() {
  return Utilities.formatDate(new Date(), SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
}

function loanSheets(ss) {
  let pay = ss.getSheetByName(LOAN_SHEET);
  if (!pay) {
    pay = getTableSheet(ss, LOAN_SHEET, LOAN_HEADERS, [2]);
    const prev = [LOAN.principal].concat(LOAN_HISTORY.map(h => h[3]));
    pay.getRange(2, 1, LOAN_HISTORY.length, LOAN_HEADERS.length).setValues(LOAN_HISTORY.map((h, i) => {
      const principal = r2(prev[i] - h[3]);
      return [h[0], h[1], h[2], h[4], 0.0535, r2(h[2] - principal), principal, '', h[3], '原表', '', new Date()];
    }));
  }
  let rba = ss.getSheetByName(RBA_SHEET);
  if (!rba) {
    rba = getTableSheet(ss, RBA_SHEET, RBA_HEADERS, [1]);
    rba.getRange(2, 1, RBA_SEED.length, 4).setValues(RBA_SEED.map(r => [r[0], r[1], '內建', new Date()]));
  }
  let dep = ss.getSheetByName(DEP_SHEET);
  if (!dep) dep = getTableSheet(ss, DEP_SHEET, DEP_HEADERS, [1]);
  return { pay, rba, dep };
}

function loanPayments(sheet) {
  return readRows(sheet, LOAN_HEADERS.length).map((r, i) => ({
    row: i + 2, n: toNum(r[0]), date: fmtDate(r[1]), amount: toNum(r[2]), status: String(r[3]), rate: toNum(r[4]),
    interest: toNum(r[5]), principal: toNum(r[6]), extra: toNum(r[7]), balance: toNum(r[8]), source: String(r[9]), note: String(r[10])
  })).filter(p => p.n > 0).sort((a, b) => a.n - b.n);
}

function rateTable(sheet, col) {
  return readRows(sheet, col).map(r => ({ date: fmtDate(r[0]), rate: toNum(r[1]), source: col > 2 ? String(r[2]) : '' }))
    .filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.date)).sort((a, b) => (a.date < b.date ? -1 : 1));
}

function rateOn(table, date) {
  let hit = null;
  table.forEach(r => { if (r.date <= date) hit = r; });
  return hit;
}

// 從澳洲央行網站抓基準利率變動（一天最多抓一次）
function updateRbaRates(force) {
  const props = PropertiesService.getScriptProperties();
  const last = Number(props.getProperty('rbaFetchedAt') || 0);
  if (!force && Date.now() - last < 20 * 3600 * 1000) return { fetched: false };
  const html = UrlFetchApp.fetch('https://www.rba.gov.au/statistics/cash-rate/', { muteHttpExceptions: true }).getContentText();
  props.setProperty('rbaFetchedAt', String(Date.now()));
  const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const found = [];
  (html.match(/<tr[\s\S]*?<\/tr>/g) || []).forEach(tr => {
    const t = tr.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
    const m = t.match(/(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{4}) ([+\-–]?\d+\.\d+) (\d+\.\d+)/);
    if (m) found.push([`${m[3]}-${pad(MON[m[2]])}-${pad(+m[1])}`, Number(m[5]) / 100]);
  });
  if (!found.length) throw new Error('讀不懂央行網頁，請稍後再試');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const { rba } = loanSheets(ss);
  const have = rateTable(rba, 3);
  const add = [];
  found.sort((a, b) => (a[0] < b[0] ? -1 : 1)).forEach(([d, r]) => {
    const cur = rateOn(have.concat(add.map(a => ({ date: a[0], rate: a[1] }))), d);
    if (!cur || Math.abs(cur.rate - r) > 1e-9) add.push([d, r, '央行網站', new Date()]);
  });
  if (add.length) rba.getRange(rba.getLastRow() + 1, 1, add.length, 4).setValues(add);
  updateDepositRef();
  return { fetched: true, added: add.length };
}

// 央行公布的銀行 12 個月定存平均利率（F4 表），只當參考值
function updateDepositRef() {
  try {
    const csv = UrlFetchApp.fetch('https://www.rba.gov.au/statistics/tables/csv/f4-data.csv', { muteHttpExceptions: true }).getContentText();
    const rows = Utilities.parseCsv(csv);
    const title = rows.find(r => r[0] === 'Title');
    if (!title) return;
    const col = title.findIndex(t => /term deposit/i.test(t) && /12 ?month/i.test(t));
    if (col < 0) return;
    for (let i = rows.length - 1; i >= 0; i--) {
      const v = Number(rows[i][col]);
      if (rows[i][col] !== '' && isFinite(v) && v > 0 && /\d{4}/.test(rows[i][0])) {
        PropertiesService.getScriptProperties().setProperty('depositRef', JSON.stringify({ rate: v / 100, asOf: rows[i][0] }));
        return;
      }
    }
  } catch (e) { /* 抓不到就沿用舊的參考值 */ }
}

// 在 Apps Script 編輯器執行一次：授權連網，並每天自動更新央行利率
function setupLoan() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'dailyRbaUpdate').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('dailyRbaUpdate').timeBased().everyDays(1).atHour(9).create();
  updateRbaRates(true);
}
function dailyRbaUpdate() { updateRbaRates(true); }

function loanGet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let fetchError = '';
  try { updateRbaRates(false); } catch (e) { fetchError = String(e.message || e); }
  const { pay, rba, dep } = loanSheets(ss);
  const props = PropertiesService.getScriptProperties();
  let depositRef = null;
  try { depositRef = JSON.parse(props.getProperty('depositRef') || 'null'); } catch (e) {}
  return {
    ok: true, today: todayYmd(), loan: LOAN,
    payments: loanPayments(pay).map(({ row, ...p }) => p),
    rates: rateTable(rba, 3),
    rbaFetchedAt: Number(props.getProperty('rbaFetchedAt') || 0),
    fetchError: /permission|授權|Authorization/i.test(fetchError) ? 'needAuth' : fetchError,
    depositRates: rateTable(dep, 2),
    depositRef: depositRef || { rate: DEP_REF_RATE, asOf: '', fallback: true }
  };
}

function loanPay(data) {
  const date = String(data.date || '');
  parseDay(date);
  const amount = Number(data.amount);
  if (!isFinite(amount) || amount <= 0) throw new Error('金額要大於 0');
  const count = Math.max(1, Math.min(12, Math.floor(Number(data.count) || 1)));
  const status = data.status === '暫存' ? '暫存' : '已繳';
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const { pay, rba } = loanSheets(ss);
  const list = loanPayments(pay);
  const last = list[list.length - 1];
  let bal = last ? last.balance : LOAN.principal;
  if (bal <= 0) throw new Error('貸款已經還清了');
  const base = rateOn(rateTable(rba, 3), date);
  const rate = r2(((base ? base.rate : 0) + LOAN.margin) * 10000) / 10000;
  // 一次繳好幾期：從最早沒繳的那期開始一期一期扣，最後一期拿剩下的（多的算提前還本金）
  const rows = [];
  let left = amount, need = 0, n = last ? last.n + 1 : 1;
  for (let k = 0; k < count && bal > 0.005; k++) {
    const interest = r2(bal * rate / 12);
    const due = r2(Math.min(bal, LOAN.monthly) + interest);
    need = r2(need + due);
    const isLast = k === count - 1;
    const paid = isLast ? r2(left) : due;
    const principal = r2(Math.min(bal, paid - interest));
    const extra = r2(Math.max(0, paid - due));
    bal = r2(bal - principal);
    left = r2(left - paid);
    const note = (count > 1 ? `一次繳 ${count} 期（共 ${amount}）` : '') + (data.note ? ' ' + String(data.note).slice(0, 100) : '');
    rows.push([n++, date, paid, status, rate, interest, principal, extra || '', bal, '頁面登記', safe(note.trim()), new Date()]);
  }
  if (count > 1 && amount < need - 0.004) throw new Error(`金額不夠繳 ${count} 期，最少要 ${need}`);
  pay.getRange(pay.getLastRow() + 1, 1, rows.length, LOAN_HEADERS.length).setValues(rows);
  return loanGet();
}

// 只能刪最後一筆，而且不能刪原表匯入的
function loanUndo(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const { pay } = loanSheets(ss);
  const list = loanPayments(pay);
  const last = list[list.length - 1];
  if (!last || last.n !== Number(data.n)) throw new Error('只能刪除最後一期');
  if (last.source === '原表') throw new Error('原表匯入的資料不能在這裡刪');
  pay.deleteRow(last.row);
  return loanGet();
}

function loanDepositRate(data) {
  const date = String(data.date || '');
  parseDay(date);
  const rate = Number(data.rate);
  if (!isFinite(rate) || rate < 0 || rate > 0.3) throw new Error('利率請填 0～30% 之間');
  const { dep } = loanSheets(SpreadsheetApp.getActiveSpreadsheet());
  const rows = rateTable(dep, 2);
  const same = rows.findIndex(r => r.date === date);
  if (same >= 0) {
    const all = readRows(dep, 3);
    const idx = all.findIndex(r => fmtDate(r[0]) === date);
    dep.getRange(idx + 2, 2, 1, 2).setValues([[rate, new Date()]]);
  } else {
    dep.appendRow([date, rate, new Date()]);
  }
  return loanGet();
}

function loanRefresh() {
  updateRbaRates(true);
  return loanGet();
}

// ===================== 共用 =====================

function fmtDate(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  return String(v);
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function toNum(v) {
  if (v === '' || v === null || v === undefined) return 0;
  return Number(v);
}

// 避免輸入的文字被試算表當成公式執行
function safe(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
