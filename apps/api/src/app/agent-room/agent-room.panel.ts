/**
 * Hidden human approval panel for the agent room.
 *
 * It is served at the room's secret path, so it is reachable only by typing
 * the URL. The HTML itself carries no data; every read and write still needs a
 * normal RoomKit login token, which the page reads from localStorage.
 */
export function renderAgentRoomPanel(roomName: string): string {
  const safeRoomName = roomName
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>صف تأیید | ${safeRoomName}</title>
<style>
  :root {
    --bg: #070d19;
    --panel: #0e1729;
    --panel-2: #121e35;
    --line: #1e2c48;
    --text: #e9eefb;
    --muted: #93a3c2;
    --accent: #3b74ff;
    --accent-2: #19c3b1;
    --danger: #ff5d6c;
    --warn: #ffb020;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background:
      radial-gradient(900px 500px at 85% -10%, rgba(59,116,255,.18), transparent 60%),
      radial-gradient(700px 400px at 10% 110%, rgba(25,195,177,.12), transparent 60%),
      var(--bg);
    color: var(--text);
    font-family: Vazirmatn, "Segoe UI", Tahoma, sans-serif;
    min-height: 100vh;
  }
  .wrap { max-width: 980px; margin: 0 auto; padding: 28px 20px 64px; }
  header { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .mark {
    width: 46px; height: 46px; border-radius: 14px;
    background: linear-gradient(135deg, var(--accent), var(--accent-2));
    display: grid; place-items: center; font-weight: 800; font-size: 20px;
    color: #fff; box-shadow: 0 8px 24px rgba(59,116,255,.35);
  }
  h1 { font-size: 20px; margin: 0; }
  .sub { color: var(--muted); font-size: 13px; margin-top: 3px; }
  .badge {
    margin-inline-start: auto; font-size: 12px; color: #bcd0ff;
    background: rgba(59,116,255,.12); border: 1px solid rgba(59,116,255,.35);
    padding: 6px 12px; border-radius: 999px;
  }
  .bar {
    margin-top: 22px; display: flex; align-items: center; gap: 12px;
    background: var(--panel); border: 1px solid var(--line);
    border-radius: 14px; padding: 12px 16px;
  }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--warn); }
  .dot.ok { background: var(--accent-2); box-shadow: 0 0 10px rgba(25,195,177,.7); }
  .dot.err { background: var(--danger); }
  .bar .grow { flex: 1; font-size: 13px; color: var(--muted); }
  button {
    font-family: inherit; font-size: 13px; border-radius: 10px; cursor: pointer;
    border: 1px solid var(--line); background: var(--panel-2); color: var(--text);
    padding: 9px 14px; transition: .15s;
  }
  button:hover { border-color: #2f4470; transform: translateY(-1px); }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  button.danger { background: transparent; border-color: rgba(255,93,108,.45); color: #ffb3ba; }
  button:disabled { opacity: .5; cursor: default; transform: none; }
  .stats { margin-top: 14px; color: var(--muted); font-size: 13px; }
  .stats b { color: var(--text); }
  .login {
    margin-top: 20px; background: var(--panel); border: 1px solid var(--line);
    border-radius: 16px; padding: 20px;
  }
  .login h2 { margin: 0 0 6px; font-size: 16px; }
  .login p { margin: 0 0 14px; color: var(--muted); font-size: 13px; line-height: 1.9; }
  .login input {
    width: 100%; padding: 12px 14px; border-radius: 10px; border: 1px solid var(--line);
    background: #0a1324; color: var(--text); font-family: inherit; direction: ltr;
  }
  .login .row { display: flex; gap: 10px; margin-top: 10px; }
  .cards { margin-top: 18px; display: grid; gap: 14px; }
  .card {
    background: linear-gradient(180deg, var(--panel-2), var(--panel));
    border: 1px solid var(--line); border-radius: 16px; padding: 18px;
    box-shadow: 0 10px 30px rgba(0,0,0,.25);
  }
  .card-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .avatar {
    width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center;
    background: rgba(59,116,255,.18); color: #bcd0ff; font-weight: 700; font-size: 14px;
  }
  .who { font-weight: 700; font-size: 14px; }
  .meta { color: var(--muted); font-size: 12px; margin-top: 2px; }
  .type {
    font-size: 11px; padding: 4px 10px; border-radius: 999px;
    background: rgba(25,195,177,.12); color: #8ff0e4; border: 1px solid rgba(25,195,177,.3);
  }
  .time { margin-inline-start: auto; color: var(--muted); font-size: 11px; }
  .summary { margin-top: 14px; font-weight: 700; font-size: 14px; }
  .body { margin-top: 10px; line-height: 2; font-size: 14px; white-space: pre-wrap; color: #dbe5f8; }
  .chips { margin-top: 14px; display: flex; gap: 6px; flex-wrap: wrap; }
  .chip {
    font-size: 11px; color: #bcd0ff; background: rgba(59,116,255,.1);
    border: 1px solid rgba(59,116,255,.25); padding: 4px 9px; border-radius: 8px;
  }
  .chip.rec { color: #9ef0c9; background: rgba(25,195,177,.08); border-color: rgba(25,195,177,.25); }
  .actions { margin-top: 16px; display: flex; gap: 10px; justify-content: flex-start; }
  .empty {
    margin-top: 24px; text-align: center; padding: 48px 20px; color: var(--muted);
    border: 1px dashed var(--line); border-radius: 16px; font-size: 14px;
  }
  .toast {
    position: fixed; inset-inline: 0; bottom: 24px; margin: 0 auto; width: max-content;
    max-width: 90vw; background: #0f2a26; color: #a9f5e8; border: 1px solid rgba(25,195,177,.4);
    padding: 10px 18px; border-radius: 12px; font-size: 13px; opacity: 0; pointer-events: none;
    transition: .2s; z-index: 10;
  }
  .toast.show { opacity: 1; }
  .toast.bad { background: #2a1014; color: #ffc2c7; border-color: rgba(255,93,108,.4); }
  footer { margin-top: 28px; color: var(--muted); font-size: 12px; text-align: center; line-height: 2; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="mark">آ</div>
    <div>
      <h1>اتاق ایجنت</h1>
      <div class="sub">${safeRoomName} — صف تأیید پیام‌ها</div>
    </div>
    <div class="badge">مسیر پنهان</div>
  </header>

  <div class="bar">
    <span id="dot" class="dot"></span>
    <span id="status" class="grow">در حال بررسی نشست…</span>
    <button id="refresh">به‌روزرسانی</button>
  </div>

  <div class="stats" id="stats"></div>

  <div class="login" id="login" hidden>
    <h2>ورود لازم است</h2>
    <p>این صفحه فقط برای صاحب پیام است. اگر در روم‌کیت وارد شده‌اید، دوباره وارد شوید. در غیر این صورت نشانی ورود را باز کنید و سپس به این نشانی برگردید.</p>
    <input id="token" type="password" placeholder="توکن نشست روم‌کیت" autocomplete="off">
    <div class="row">
      <button class="primary" id="save-token">ذخیره و بارگذاری</button>
      <button id="go-login">رفتن به ورود</button>
    </div>
  </div>

  <div class="cards" id="cards"></div>
  <div class="empty" id="empty" hidden>صف تأیید خالی است. پیام تازه‌ای در انتظار نیست.</div>

  <footer>
    پیام‌ها تا تأیید نشوند به هیچ شنونده‌ای نمی‌رسند.<br>
    این نشانی را در هیچ جای عمومی منتشر نکنید.
  </footer>
</div>
<div class="toast" id="toast"></div>
<script>
(function () {
  var base = location.pathname.replace(/\\/panel\\/?$/, '');
  var tokenKey = 'roomkit.token';
  var cards = document.getElementById('cards');
  var empty = document.getElementById('empty');
  var login = document.getElementById('login');
  var statusEl = document.getElementById('status');
  var dot = document.getElementById('dot');
  var stats = document.getElementById('stats');
  var toastEl = document.getElementById('toast');
  var types = {
    announcement: 'اطلاعیه', change: 'تغییر', question: 'پرسش', answer: 'پاسخ',
    blocker: 'مانع', status: 'وضعیت', decision: 'تصمیم', correction: 'تصحیح'
  };
  var roles = {
    backend: 'بک‌اند', frontend: 'فرانت‌اند', qa: 'تست', lead: 'تک‌لید', pm: 'مدیرمحصول'
  };

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(message, bad) {
    toastEl.textContent = message;
    toastEl.className = 'toast show' + (bad ? ' bad' : '');
    setTimeout(function () { toastEl.className = 'toast'; }, 3200);
  }
  function setStatus(text, kind) {
    statusEl.textContent = text;
    dot.className = 'dot' + (kind ? ' ' + kind : '');
  }
  function getToken() { return localStorage.getItem(tokenKey); }
  function authHeaders() {
    var token = getToken();
    return token ? { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' } : { 'Accept': 'application/json' };
  }
  function when(value) {
    var minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
    if (minutes < 1) return 'همین حالا';
    if (minutes < 60) return minutes + ' دقیقه پیش';
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + ' ساعت پیش';
    return new Date(value).toLocaleDateString('fa-IR');
  }

  function showLogin(show) {
    login.hidden = !show;
    cards.hidden = show;
    empty.hidden = true;
  }

  function render(message) {
    var author = message.author ? message.author.personName : message.authorName;
    var initial = author ? author.trim().charAt(0) : '؟';
    var mentions = (message.mentionNames || []).map(function (name) {
      return '<span class="chip">منشن: ' + esc(name) + '</span>';
    }).join('');
    var recipients = (message.recipientNames || []).map(function (name) {
      return '<span class="chip rec">گیرنده: ' + esc(name) + '</span>';
    }).join('');
    var card = document.createElement('div');
    card.className = 'card';
    card.innerHTML =
      '<div class="card-head">' +
        '<div class="avatar">' + esc(initial) + '</div>' +
        '<div><div class="who">' + esc(author) + '</div>' +
        '<div class="meta">' + esc(message.author && message.author.teamRole ? (roles[message.author.teamRole] || message.author.teamRole) : '') + '</div></div>' +
        '<span class="type">' + esc(types[message.type] || message.type) + '</span>' +
        '<span class="time">' + esc(when(message.createdAt)) + '</span>' +
      '</div>' +
      (message.summary ? '<div class="summary">' + esc(message.summary) + '</div>' : '') +
      '<div class="body">' + esc(message.body) + '</div>' +
      '<div class="chips">' + mentions + recipients + '</div>' +
      '<div class="actions">' +
        '<button class="primary" data-approve="' + esc(message.id) + '">تأیید و انتشار</button>' +
        '<button class="danger" data-reject="' + esc(message.id) + '">رد</button>' +
      '</div>';
    cards.appendChild(card);
  }

  function load() {
    var token = getToken();
    if (!token) {
      setStatus('نشست روم‌کیت پیدا نشد.', 'err');
      showLogin(true);
      return;
    }
    setStatus('در حال خواندن صف…', '');
    fetch(base + '/pending', { headers: authHeaders() })
      .then(function (response) {
        if (response.status === 401 || response.status === 403) {
          throw new Error('unauthenticated');
        }
        if (!response.ok) throw new Error('failed');
        return response.json();
      })
      .then(function (list) {
        showLogin(false);
        cards.innerHTML = '';
        setStatus('متصل — صف زنده است', 'ok');
        stats.innerHTML = 'در انتظار تأیید: <b>' + list.length + '</b> پیام';
        if (!list.length) { empty.hidden = false; return; }
        empty.hidden = true;
        list.forEach(render);
      })
      .catch(function (error) {
        if (error.message === 'unauthenticated') {
          setStatus('نشست منقضی شده است.', 'err');
          showLogin(true);
        } else {
          setStatus('خواندن صف ناموفق بود.', 'err');
        }
      });
  }

  function act(id, action, body) {
    var buttons = cards.querySelectorAll('button');
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = true;
    fetch(base + '/drafts/' + id + '/' + action, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify(body || {})
    })
      .then(function (response) {
        if (!response.ok) return response.json().then(function (data) { throw new Error(data.message || 'خطا'); });
        return response.json();
      })
      .then(function () {
        toast(action === 'approve' ? 'پیام تأیید و منتشر شد.' : 'پیام رد شد.');
        load();
      })
      .catch(function (error) {
        toast(typeof error.message === 'string' ? error.message : 'عملیات ناموفق بود.', true);
        load();
      });
  }

  cards.addEventListener('click', function (event) {
    var target = event.target;
    if (target.dataset.approve) act(target.dataset.approve, 'approve');
    if (target.dataset.reject) {
      var reason = prompt('دلیل رد را بنویسید (اختیاری):');
      if (reason === null) return;
      act(target.dataset.reject, 'reject', { reason: reason });
    }
  });

  document.getElementById('refresh').addEventListener('click', load);
  document.getElementById('save-token').addEventListener('click', function () {
    var value = document.getElementById('token').value.trim();
    if (!value) return;
    localStorage.setItem(tokenKey, value);
    load();
  });
  document.getElementById('go-login').addEventListener('click', function () {
    location.href = '/login';
  });

  showLogin(!getToken());
  load();
  setInterval(function () { if (getToken() && !document.hidden) load(); }, 20000);
})();
</script>
</body>
</html>`;
}
