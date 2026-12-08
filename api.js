// 共用：讀設定、呼叫 Apps Script
const Api = {
  async getSettings() {
    const s = await chrome.storage.sync.get(['url', 'token', 'name']);
    return { url: s.url || '', token: s.token || '', name: s.name || '' };
  },

  async call(payload, settings) {
    const s = settings || (await Api.getSettings());
    if (!s.url) throw new Error('Sheet URL not set');
    let res;
    try {
      res = await fetch(s.url, {
        method: 'POST',
        // 用 text/plain 送，Apps Script 讀 e.postData.contents
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...payload, token: s.token, name: s.name }),
        redirect: 'follow',
        // 不帶 Google 登入資訊：瀏覽器同時登入多個 Google 帳號時，
        // 帶 cookie 會讓 Apps Script 回錯誤頁
        credentials: 'omit'
      });
    } catch (e) {
      throw new Error('Cannot reach server. Check network or URL');
    }
    const text = await res.text();
    let r;
    try {
      r = JSON.parse(text);
    } catch (e) {
      throw new Error(describeBadResponse(res, text));
    }
    if (r && r.ok === false && /未知的動作/.test(r.error || '')) {
      throw new Error('Apps Script is outdated. Deploy a new version');
    }
    return r;
  }
};

// 把 Google 回的 HTML 頁面翻成看得懂的原因
function describeBadResponse(res, text) {
  const title = ((text.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '').trim();
  const body = text.replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const where = `（HTTP ${res.status}，${res.url.split('?')[0]}）`;

  if (/accounts\.google\.com|ServiceLogin|登入|Sign in/i.test(res.url + title)) {
    return 'Redirected to Google sign-in: deployment access is not "Anyone".' + where;
  }
  if (/指令碼函式|Script function not found/i.test(body)) {
    return 'Deployment has no code. Paste Code.gs, save, and deploy a new version.' + where;
  }
  if (/找不到|not found|無法開啟|unable to open/i.test(title + body)) {
    return 'Deployment not found. Check the URL.' + where;
  }
  if (/doPost|ReferenceError|TypeError|SyntaxError|Exception|錯誤|Error/i.test(body)) {
    return 'Apps Script error: ' + body.slice(0, 160) + where;
  }
  return 'Unexpected response: ' + (title || body.slice(0, 160) || '(empty)') + where;
}

function todayStr() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function money(n) {
  return Number(n || 0).toLocaleString('zh-TW');
}
