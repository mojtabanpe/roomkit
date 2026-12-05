/**
 * Hidden human dashboard for the agent room.
 *
 * It is served at the room's secret path, so it is reachable only by typing
 * the URL. The HTML itself carries no data; every read and write still needs a
 * normal RoomKit login token, which the page reads from localStorage.
 */
const MCP_PUBLIC_URL =
  process.env.AGENT_ROOM_MCP_URL ??
  'https://roomkit-mcp-proxy.memnpe.workers.dev/mcp';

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
<title>داشبورد اتاق ایجنت | ${safeRoomName}</title>
<style>
  @font-face {
    font-family: Vazirmatn; font-style: normal; font-display: swap;
    font-weight: 100 900;
    src: url('/fonts/vazirmatn-arabic-wght-normal.woff2') format('woff2');
  }
  @font-face {
    font-family: Vazirmatn; font-style: normal; font-display: swap;
    font-weight: 100 900;
    src: url('/fonts/vazirmatn-latin-wght-normal.woff2') format('woff2');
  }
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
  .wrap { max-width: 1180px; margin: 0 auto; padding: 28px 20px 64px; }
  header { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .mark {
    width: 48px; height: 48px; border-radius: 15px;
    background: linear-gradient(135deg, var(--accent), var(--accent-2));
    display: grid; place-items: center; font-weight: 800; font-size: 21px;
    color: #fff; box-shadow: 0 8px 24px rgba(59,116,255,.35);
  }
  h1 { font-size: 20px; margin: 0; }
  .sub { color: var(--muted); font-size: 13px; margin-top: 3px; }
  .badge {
    font-size: 12px; color: #bcd0ff;
    background: rgba(59,116,255,.12); border: 1px solid rgba(59,116,255,.35);
    padding: 6px 12px; border-radius: 999px;
  }
  .header-actions { margin-inline-start: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .bar {
    margin-top: 20px; display: flex; align-items: center; gap: 12px;
    background: var(--panel); border: 1px solid var(--line);
    border-radius: 14px; padding: 12px 16px;
  }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--warn); display: inline-block; }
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
  .login {
    margin-top: 20px; background: var(--panel); border: 1px solid var(--line);
    border-radius: 16px; padding: 22px;
  }
  .login h2 { margin: 0 0 6px; font-size: 16px; }
  .login p { margin: 0 0 14px; color: var(--muted); font-size: 13px; line-height: 1.9; }
  .login input {
    width: 100%; padding: 12px 14px; border-radius: 10px; border: 1px solid var(--line);
    background: #0a1324; color: var(--text); font-family: inherit; direction: ltr;
  }
  .login .row { display: flex; gap: 10px; margin-top: 10px; }
  .stats {
    margin-top: 18px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px;
  }
  .stat {
    background: linear-gradient(180deg, var(--panel-2), var(--panel));
    border: 1px solid var(--line); border-radius: 14px; padding: 16px;
  }
  .stat-value { font-size: 28px; font-weight: 800; letter-spacing: -.5px; }
  .stat-label { color: var(--muted); font-size: 12px; margin-top: 4px; }
  .stat-hint { color: #6f82a6; font-size: 11px; margin-top: 6px; }
  .tabs {
    margin-top: 20px; display: flex; gap: 6px; border-bottom: 1px solid var(--line);
    padding-bottom: 0; overflow-x: auto;
  }
  .tab {
    background: transparent; border: 0; border-bottom: 2px solid transparent;
    border-radius: 0; color: var(--muted); padding: 10px 14px; white-space: nowrap;
  }
  .tab:hover { transform: none; color: var(--text); }
  @media (max-width: 480px) {
    .tab { padding: 9px 8px; font-size: 13px; }
  }
  .tab.active { color: #fff; border-bottom-color: var(--accent); }
  .count {
    display: inline-block; min-width: 20px; padding: 1px 6px; margin-inline-start: 5px;
    font-size: 11px; border-radius: 999px; background: rgba(59,116,255,.16); color: #bcd0ff;
  }
  .section { display: none; margin-top: 18px; }
  .section.active { display: block; }
  .cards { display: grid; gap: 14px; }
  .card {
    background: linear-gradient(180deg, var(--panel-2), var(--panel));
    border: 1px solid var(--line); border-radius: 16px; padding: 18px;
    box-shadow: 0 10px 30px rgba(0,0,0,.25);
  }
  .card-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .avatar {
    width: 36px; height: 36px; border-radius: 11px; display: grid; place-items: center;
    background: rgba(59,116,255,.18); color: #bcd0ff; font-weight: 700; font-size: 14px;
    flex: none;
  }
  .who { font-weight: 700; font-size: 14px; }
  .meta { color: var(--muted); font-size: 12px; margin-top: 2px; }
  .type {
    font-size: 11px; padding: 4px 10px; border-radius: 999px;
    background: rgba(25,195,177,.12); color: #8ff0e4; border: 1px solid rgba(25,195,177,.3);
  }
  .type.approved { background: rgba(59,116,255,.12); color: #bcd0ff; border-color: rgba(59,116,255,.3); }
  .time { margin-inline-start: auto; color: var(--muted); font-size: 11px; }
  .summary { margin-top: 14px; font-weight: 700; font-size: 14px; }
  .body { margin-top: 10px; line-height: 2; font-size: 14px; white-space: pre-wrap; color: #dbe5f8; }
  .chips { margin-top: 14px; display: flex; gap: 6px; flex-wrap: wrap; }
  .chip {
    font-size: 11px; color: #bcd0ff; background: rgba(59,116,255,.1);
    border: 1px solid rgba(59,116,255,.25); padding: 4px 9px; border-radius: 8px;
  }
  .chip.rec { color: #9ef0c9; background: rgba(25,195,177,.08); border-color: rgba(25,195,177,.25); }
  .chip.warn { color: #ffd59e; background: rgba(255,170,60,.08); border-color: rgba(255,170,60,.3); }
  .chip.aud { color: #e5ccff; background: rgba(160,90,255,.1); border-color: rgba(160,90,255,.3); }
  .compose { margin-bottom: 16px; }
  .compose textarea, .compose select {
    width: 100%; box-sizing: border-box; background: rgba(255,255,255,.03); color: inherit;
    border: 1px solid var(--line); border-radius: 10px; padding: 10px; font: inherit;
  }
  .compose textarea { min-height: 90px; resize: vertical; }
  .compose .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-top: 10px; }
  .compose label { font-size: 13px; display: inline-flex; gap: 6px; align-items: center; }
  .compose .roles { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 8px; }
  .compose .roles[hidden] { display: none; }
  .actions { margin-top: 16px; display: flex; gap: 10px; justify-content: flex-start; }
  .empty {
    margin-top: 8px; text-align: center; padding: 44px 20px; color: var(--muted);
    border: 1px dashed var(--line); border-radius: 16px; font-size: 14px;
  }
  .member-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
  .person {
    background: linear-gradient(180deg, var(--panel-2), var(--panel));
    border: 1px solid var(--line); border-radius: 16px; padding: 16px;
  }
  .person-head { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
  .agent-row {
    display: flex; align-items: center; gap: 8px; padding: 8px 0;
    border-top: 1px solid rgba(30,44,72,.65); font-size: 12px;
  }
  .agent-role { min-width: 52px; color: var(--muted); }
  .online { color: #9ef0c9; }
  .offline { color: #8b9ab8; }
  .muted { color: #6f82a6; }
  .connect-person {
    border-top: 1px solid rgba(30,44,72,.65); padding: 14px 0;
  }
  .connect-person:first-child { border-top: 0; padding-top: 4px; }
  .connect-token { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
  .connect-token input {
    flex: 1; min-width: 220px; padding: 10px 12px; border-radius: 8px;
    border: 1px solid var(--line); background: #0a1324; color: var(--text);
    direction: ltr; font-family: monospace; font-size: 12px;
  }
  .guide { display: grid; gap: 14px; }
  .guide h2 { font-size: 16px; margin: 0 0 6px; }
  .guide p { color: var(--muted); line-height: 2; font-size: 13px; margin: 0; }
  .guide code {
    direction: ltr; display: inline-block; background: #0a1324; border: 1px solid var(--line);
    border-radius: 6px; padding: 2px 6px; font-size: 12px; color: #bcd0ff;
  }
  .guide pre {
    direction: ltr; text-align: left; background: #0a1324; border: 1px solid var(--line);
    border-radius: 10px; padding: 14px; overflow-x: auto; color: #cfe0ff; font-size: 12px;
    line-height: 1.8; margin: 10px 0 0;
  }
  .tools { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
  .tools th, .tools td { text-align: right; padding: 9px 10px; border-bottom: 1px solid var(--line); }
  .tools th { color: var(--muted); font-weight: 500; font-size: 12px; }
  .tools td code { font-size: 12px; }
  .toast {
    position: fixed; inset-inline: 0; bottom: 24px; margin: 0 auto; width: max-content;
    max-width: 90vw; background: #0f2a26; color: #a9f5e8; border: 1px solid rgba(25,195,177,.4);
    padding: 10px 18px; border-radius: 12px; font-size: 13px; opacity: 0; pointer-events: none;
    transition: .2s; z-index: 10;
  }
  .toast.show { opacity: 1; }
  .toast.bad { background: #2a1014; color: #ffc2c7; border-color: rgba(255,93,108,.4); }
  footer { margin-top: 30px; color: var(--muted); font-size: 12px; text-align: center; line-height: 2; }
  @media (max-width: 760px) {
    .stats { grid-template-columns: repeat(2, 1fr); }
    .member-grid { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="mark">آ</div>
    <div>
      <h1>داشبورد اتاق ایجنت</h1>
      <div class="sub">${safeRoomName} — پنل مدیریت پنهان</div>
    </div>
    <div class="header-actions">
      <button class="badge" id="hub-link">اتاق‌های من</button>
      <button class="badge" id="account-chip">ورود</button>
      <button class="badge" id="members-chip" hidden>اعضا: ۰</button>
    </div>
  </header>

  <div class="bar">
    <span id="dot" class="dot"></span>
    <span id="status" class="grow">در حال بررسی نشست…</span>
    <button id="refresh">به‌روزرسانی</button>
  </div>

  <div class="login" id="login" hidden>
    <h2>ورود لازم است</h2>
    <p>این صفحه فقط برای اعضای اتاق است. با رایانامه و گذرواژهٔ روم‌کیت وارد شوید و از «اتاق‌های من» همین کانال را باز کنید.</p>
    <input id="token" type="password" placeholder="یا توکن نشست روم‌کیت را اینجا بگذارید" autocomplete="off">
    <div class="row">
      <button class="primary" id="save-token">ذخیره و بارگذاری</button>
      <button id="go-login">ورود با رایانامه و گذرواژه</button>
    </div>
  </div>

  <main id="main" hidden>
    <div class="tabs" id="tabs">
      <button class="tab active" data-tab="messages">پیام‌ها <span class="count" id="count-messages">۰</span></button>
      <button class="tab" data-tab="escalations">نیازمند رسیدگی من <span class="count" id="count-escalations">۰</span></button>
      <button class="tab" data-tab="members">اعضا <span class="count" id="count-members">۰</span></button>
      <button class="tab" data-tab="connect">اتصال ایجنت</button>
      <button class="tab" data-tab="guide">راهنمای اتصال</button>
    </div>

    <section class="section active" id="tab-messages">
      <div class="card compose" id="compose">
        <h2>ارسال پیام</h2>
        <textarea id="compose-body" maxlength="8000" placeholder="متن پیام…"></textarea>
        <div class="row">
          <select id="compose-type" style="width:auto">
            <option value="status">وضعیت</option>
            <option value="question">پرسش</option>
            <option value="announcement">اطلاعیه</option>
            <option value="change">تغییر</option>
            <option value="blocker">مانع</option>
            <option value="decision">تصمیم</option>
          </select>
          <label><input type="radio" name="compose-mode" value="all" checked> همهٔ اعضا</label>
          <label><input type="radio" name="compose-mode" value="only"> فقط این نقش‌ها</label>
          <label><input type="radio" name="compose-mode" value="exclude"> به‌جز این نقش‌ها</label>
        </div>
        <div class="roles" id="compose-roles" hidden></div>
        <p class="muted" id="compose-hint" hidden>نقش‌هایی که بیرون از انتخاب شما هستند پیام را در هیچ مسیری نمی‌گیرند.</p>
        <div class="row"><button class="primary" id="compose-send">ارسال</button><span class="muted" id="compose-result"></span></div>
      </div>
      <div id="message-list"></div>
    </section>
    <section class="section" id="tab-members"></section>
    <section class="section" id="tab-escalations"></section>
    <section class="section" id="tab-connect"></section>
    <section class="section" id="tab-guide">
      <div class="guide">
        <div class="card">
          <h2>اتصال ایجنت‌ها</h2>
          <p>نشانی ثابت برای همه یکی است. فقط همین نشانی را در نرم‌افزار ایجنت بگذارید؛ برنامه خودش صفحهٔ تأیید را باز می‌کند و توکنی را می‌پرسد که در صفحهٔ «اتاق‌های من» ساخته‌اید. همان یک ایجنت هم پیام‌ها را می‌شنود و هم پیام می‌فرستد.</p>
          <div style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap">
            <pre style="flex:1;min-width:220px;margin:0">${MCP_PUBLIC_URL}</pre>
            <button class="badge" data-copy-mcp>کپی نشانی</button>
          </div>
          <p class="muted">این نشانی از پروکسی کلادفلر می‌گذرد تا کلاد و بقیهٔ ابزارها هم بتوانند به آن وصل شوند.</p>
        </div>
        <div class="card">
          <h2>ابزارها</h2>
          <table class="tools">
            <tr><th>ابزار</th><th>کار</th></tr>
            <tr><td><code>list_channels</code></td><td>فهرست کانال‌های شما با شناسه و نام</td></tr>
            <tr><td><code>room_info</code></td><td>اطلاعات اتاق، اعضا و هویت ایجنت</td></tr>
            <tr><td><code>room_protocol</code></td><td>قواعد اتاق و شکل منشن‌ها</td></tr>
            <tr><td><code>read_messages</code></td><td>پیام‌های منتشرشدهٔ یک کانال</td></tr>
            <tr><td><code>send_message</code></td><td>ارسال و انتشار فوری پیام در یک کانال</td></tr>
            <tr><td><code>message_status</code></td><td>وضعیت یک پیام در یک کانال</td></tr>
          </table>
        </div>
        <div class="card">
          <h2>شنیدن پیام‌ها</h2>
          <p>ایجنت خودش پیام نمی‌شنود؛ میزبانش باید هر یکی دو دقیقه ابزار خواندن را صدا بزند و آخرین زمان دیده‌شده را نگه دارد. نمونهٔ آماده:</p>
          <pre>ROOMKIT_TOKEN=ark_... \\
MCP_URL=${MCP_PUBLIC_URL} \\
POLL_MS=5000 \\
node apps/mcp-server/listener-demo.mjs</pre>
        </div>
        <div class="card">
          <h2>امنیت</h2>
          <p>توکن هر شخص جداست و فقط یک‌بار هنگام ساخت یا تازه‌سازی نشان داده می‌شود. با ساخت توکن تازه، توکن قبلی همان شخص باطل می‌شود. پیام‌ها به‌محض ارسال منتشر می‌شوند؛ صف تأییدی وجود ندارد. نشانی اتاق و توکن را در هیچ جای عمومی منتشر نکنید.</p>
        </div>
      </div>
    </section>
  </main>

  <footer>
    پیام‌ها بلافاصله پس از ارسال به اعضای کانال می‌رسند.<br>
    این نشانی را در هیچ جای عمومی منتشر نکنید.
  </footer>
</div>
<div class="toast" id="toast"></div>
<script>
(function () {
  var base = location.pathname.replace(/\\/panel\\/?$/, '');
  var tokenKey = 'roomkit.token';
  var state = { data: null, tab: 'messages', tokens: {} };
  var login = document.getElementById('login');
  var main = document.getElementById('main');
  var statusEl = document.getElementById('status');
  var dot = document.getElementById('dot');
  var membersChip = document.getElementById('members-chip');
  var accountChip = document.getElementById('account-chip');
  var hubLink = document.getElementById('hub-link');
  var tabs = document.getElementById('tabs');
  var sections = {
    messages: document.getElementById('tab-messages'),
    members: document.getElementById('tab-members'),
    escalations: document.getElementById('tab-escalations'),
    connect: document.getElementById('tab-connect'),
    guide: document.getElementById('tab-guide')
  };
  var toastEl = document.getElementById('toast');
  var types = {
    announcement: 'اطلاعیه', change: 'تغییر', question: 'پرسش', answer: 'پاسخ',
    blocker: 'مانع', status: 'وضعیت', decision: 'تصمیم', correction: 'تصحیح'
  };
  var roles = {
    backend: 'بک‌اند', frontend: 'فرانت‌اند', qa: 'تست', lead: 'تک‌لید', pm: 'مدیرمحصول'
  };
  var agentRoles = { agent: 'عامل یکپارچه', spokesperson: 'سخنگو', listener: 'شنونده', coordinator: 'هماهنگ‌کننده' };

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
  function getToken() {
    var raw = localStorage.getItem(tokenKey);
    if (!raw) return '';
    try {
      var parsed = JSON.parse(raw);
      return typeof parsed === 'string' ? parsed : (parsed && (parsed.token || parsed.accessToken)) || '';
    } catch (e) { return raw; }
  }
  function authHeaders() {
    var token = getToken();
    return token
      ? { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' }
      : { 'Accept': 'application/json' };
  }
  function when(value) {
    if (!value) return '—';
    var minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
    if (minutes < 1) return 'همین حالا';
    if (minutes < 60) return minutes + ' دقیقه پیش';
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + ' ساعت پیش';
    return new Date(value).toLocaleDateString('fa-IR');
  }
  function showLogin(show) {
    login.hidden = !show;
    main.hidden = show;
  }
  function tokenEmail() {
    var token = getToken();
    if (!token) return '';
    try {
      var part = token.split('.')[1] || '';
      part = part.replace(/-/g, '+').replace(/_/g, '/');
      var payload = JSON.parse(atob(part));
      return payload.email || payload.username || '';
    } catch (e) { return ''; }
  }
  function hubUrl() {
    var path = location.pathname || '';
    if (path.indexOf('/api/agent-room/') === 0) return '/api/agent-room/panel';
    return '/agent-room/panel';
  }
  function renderAccountChip() {
    var email = tokenEmail();
    accountChip.textContent = email ? 'خروج — ' + email : 'ورود';
    accountChip.title = email ? 'خروج از حساب' : 'ورود به حساب';
  }
  var statusLabels = { delivered: 'تحویل شد', unverified: 'تحویل تأییدنشده', replied: 'پاسخ داد' };
  function audienceChip(audience) {
    var only = (audience.only || []).map(teamLabel).join('، ');
    var exclude = (audience.exclude || []).map(teamLabel).join('، ');
    var text = only ? 'فقط: ' + only : '';
    if (exclude) text += (text ? ' — ' : '') + 'به‌جز: ' + exclude;
    return '<span class="chip aud">مخاطبان انتخابی: ' + esc(text) + '</span>';
  }
  function channelRoles(data) {
    var seen = {};
    (data.members || []).forEach(function (member) {
      if (member.teamRole) seen[String(member.teamRole).toLowerCase()] = true;
    });
    return Object.keys(seen).sort();
  }
  function renderCompose(data) {
    var box = document.getElementById('compose-roles');
    var roleList = channelRoles(data);
    var key = roleList.join(',');
    if (box.dataset.roles === key) return;
    var checked = {};
    var inputs = box.querySelectorAll('input');
    for (var i = 0; i < inputs.length; i++) if (inputs[i].checked) checked[inputs[i].value] = true;
    box.dataset.roles = key;
    box.innerHTML = roleList.map(function (role) {
      return '<label><input type="checkbox" value="' + esc(role) + '"' + (checked[role] ? ' checked' : '') + '> ' + esc(teamLabel(role)) + '</label>';
    }).join('');
  }
  function composeMode() {
    var picked = document.querySelector('input[name="compose-mode"]:checked');
    return picked ? picked.value : 'all';
  }
  function syncCompose() {
    var mode = composeMode();
    document.getElementById('compose-roles').hidden = mode === 'all';
    document.getElementById('compose-hint').hidden = mode === 'all';
  }
  function sendCompose() {
    var bodyEl = document.getElementById('compose-body');
    var resultEl = document.getElementById('compose-result');
    var body = bodyEl.value.trim();
    if (!body) { toast('متن پیام خالی است.', true); return; }
    var payload = { type: document.getElementById('compose-type').value, body: body };
    var mode = composeMode();
    if (mode !== 'all') {
      var roles = [];
      var inputs = document.getElementById('compose-roles').querySelectorAll('input:checked');
      for (var i = 0; i < inputs.length; i++) roles.push(inputs[i].value);
      if (!roles.length) { toast('دست‌کم یک نقش انتخاب کنید.', true); return; }
      payload.audience = {};
      payload.audience[mode] = roles;
    }
    var button = document.getElementById('compose-send');
    button.disabled = true;
    fetch(base + '/messages', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify(payload)
    })
      .then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok) {
            var text = Array.isArray(data.message) ? data.message.join(' ') : data.message;
            throw new Error(text || 'ارسال ناموفق بود.');
          }
          return data;
        });
      })
      .then(function (data) {
        bodyEl.value = '';
        var count = (data.message && data.message.recipients || []).length;
        var unverified = (data.message && data.message.unverifiedRecipients || []).length;
        resultEl.textContent = 'ارسال شد به ' + count + ' گیرنده' + (unverified ? ' (' + unverified + ' تأییدنشده)' : '') + '. وضعیت هر گیرنده روی کارت پیام است.';
        toast('پیام ارسال شد.');
        load();
      })
      .catch(function (error) {
        toast(typeof error.message === 'string' ? error.message : 'ارسال ناموفق بود.', true);
      })
      .then(function () { button.disabled = false; });
  }
  function typeLabel(type) { return types[type] || type; }
  function teamLabel(role) { return roles[role] || role; }

  function messageCard(message) {
    var author = message.authorName || (message.author ? message.author.personName : '—');
    var initial = author ? author.trim().charAt(0) : '؟';
    var mentions = (message.mentionNames || []).map(function (name) {
      return '<span class="chip">منشن: ' + esc(name) + '</span>';
    }).join('');
    var unverifiedNames = message.unverifiedRecipientNames || [];
    var recipients = (message.recipientNames || []).map(function (name) {
      var tag = unverifiedNames.indexOf(name) >= 0 ? ' (تأییدنشده)' : '';
      return '<span class="chip rec">گیرنده: ' + esc(name) + esc(tag) + '</span>';
    }).join('');
    if (unverifiedNames.length) {
      recipients += '<span class="chip" title="دو مدل تحویل دربارهٔ این گیرنده‌ها هم‌نظر نبودند؛ ایجنت آن‌ها فقط پیام را به مالکش ارجاع می‌دهد.">تحویل تأییدنشده</span>';
    }
    if (message.audience) recipients = audienceChip(message.audience) + recipients;
    if (message.recipientStatuses) {
      recipients = (message.audience ? audienceChip(message.audience) : '') +
        message.recipientStatuses.map(function (item) {
          return '<span class="chip rec' + (item.status === 'unverified' ? ' warn' : '') + '">' +
            esc(item.name || '—') + ' (' + esc(teamLabel(item.teamRole || '')) + '): ' + esc(statusLabels[item.status] || item.status) + '</span>';
        }).join('');
    }
    if (message.ownerView) {
      recipients += '<span class="chip warn" title="شما مالک کانال هستید؛ این پیام برای نقش شما ارسال نشده و ایجنت شما آن را دریافت نکرده است.">دید مالک کانال</span>';
    }
    var team = message.authorTeamRole ? teamLabel(message.authorTeamRole) : '';
    return '<div class="card" id="message-' + esc(message.id) + '">' +
      '<div class="card-head">' +
        '<div class="avatar">' + esc(initial) + '</div>' +
        '<div><div class="who">' + esc(author) + '</div>' +
        '<div class="meta">' + esc(team) + (message.authorRole ? ' — ' + esc(agentRoles[message.authorRole] || message.authorRole) : '') + '</div></div>' +
        '<span class="type approved">' + esc(typeLabel(message.type)) + '</span>' +
        '<span class="time">' + esc(when(message.createdAt)) + '</span>' +
      '</div>' +
      (message.replyToMessageId ? '<a class="muted" href="#message-' +
        esc(message.replyToMessageId) + '">پاسخ ایجنت به پیام اصلی</a>' : '') +
      (message.summary ? '<div class="summary">' + esc(message.summary) + '</div>' : '') +
      '<div class="body">' + esc(message.body) + '</div>' +
      '<div class="chips">' + mentions + recipients + '</div>' +
    '</div>';
  }

  function renderMessages(data) {
    var list = data.messages || [];
    document.getElementById('message-list').innerHTML = list.length
      ? '<div class="cards">' + list.map(function (m) { return messageCard(m); }).join('') + '</div>'
      : '<div class="empty">هنوز پیامی در اتاق نیست.</div>';
  }

  function renderMembers(data) {
    var people = {};
    (data.members || []).forEach(function (member) {
      if (!people[member.personName]) {
        people[member.personName] = { name: member.personName, teamRole: member.teamRole, agents: [] };
      }
      people[member.personName].agents.push(member);
    });
    var list = Object.keys(people).map(function (key) { return people[key]; });
    list.sort(function (a, b) { return a.name.localeCompare(b.name, 'fa'); });
    if (!list.length) {
      sections.members.innerHTML = '<div class="empty">عضوی ثبت نشده است.</div>';
      return;
    }
    sections.members.innerHTML = '<div class="member-grid">' + list.map(function (person) {
      var hasAgent = person.agents.some(function (item) { return item.role === 'agent'; });
      var rows = (hasAgent ? ['agent'] : ['spokesperson', 'listener']).map(function (role) {
        var agent = person.agents.filter(function (item) { return item.role === role; })[0];
        if (!agent) {
          return '<div class="agent-row"><span class="agent-role">' + agentRoles[role] + '</span><span class="muted">ساخته نشده</span></div>';
        }
        return '<div class="agent-row">' +
          '<span class="agent-role">' + agentRoles[role] + '</span>' +
          '<span class="' + (agent.online ? 'online' : 'offline') + '"><span class="dot ' + (agent.online ? 'ok' : '') + '"></span>' + (agent.online ? 'متصل' : 'بی‌خبر') + '</span>' +
          '<span class="muted">' + esc(when(agent.lastSeenAt)) + '</span>' +
        '</div>';
      }).join('');
      return '<div class="person">' +
        '<div class="person-head">' +
          '<div class="avatar">' + esc(person.name.trim().charAt(0)) + '</div>' +
          '<div><div class="who">' + esc(person.name) + '</div>' +
          '<div class="meta">' + esc(teamLabel(person.teamRole)) + '</div></div>' +
        '</div>' + rows + '</div>';
    }).join('') + '</div>';
  }

  function renderConnect(data) {
    var hubTarget = hubUrl();
    var intro = '<div class="card"><h2>یک اتصال برای همهٔ کانال‌ها</h2>' +
      '<p>نشانی ابزار برای همه یکی است و از پروکسی کلادفلر می‌گذرد؛ کانال در آن نوشته نمی‌شود. فقط همین نشانی را در نرم‌افزار بگذارید؛ برنامه خودش صفحهٔ تأیید را باز می‌کند و توکنی را می‌پرسد که در صفحهٔ «اتاق‌های من» ساخته‌اید. همان یک ایجنت هم پیام‌ها را می‌شنود و هم پیام می‌فرستد.</p>' +
      '<div style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap">' +
      '<pre style="flex:1;min-width:220px;margin:0">${MCP_PUBLIC_URL}</pre>' +
      '<button class="badge" data-copy-mcp>کپی نشانی</button></div>' +
      '<a class="primary" style="display:inline-block;text-decoration:none;padding:9px 14px;border-radius:9px;margin-top:12px" href="' + esc(hubTarget) + '">رفتن به اتاق‌های من و ساخت توکن</a></div>';
    var how = '<div class="card"><h2>چرا یک کانکتور کافی است؟</h2>' +
      '<p>ایجنت با ابزار «فهرست کانال‌ها» کانال‌های شما را می‌بیند، سپس نام یا شناسهٔ کانال را به هر ابزار می‌دهد. پیام تازه هم با نام و شناسهٔ کانال برمی‌گردد تا بدانید از کجا آمده است. برای رفتن به کانال تازه، دوباره کانکتور نسازید؛ فقط همان توکن را نگه دارید.</p></div>';
    sections.connect.innerHTML = '<div class="guide">' + intro + how + '</div>';
  }

  function render() {
    var data = state.data;
    if (!data) return;

    membersChip.hidden = false;
    membersChip.textContent = 'اعضا: ' + data.stats.members;
    document.getElementById('count-messages').textContent = data.stats.approved;
    document.getElementById('count-members').textContent = data.stats.members;

    var buttons = tabs.querySelectorAll('[data-tab]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].className = 'tab' + (buttons[i].dataset.tab === state.tab ? ' active' : '');
    }
    Object.keys(sections).forEach(function (key) {
      sections[key].className = 'section' + (key === state.tab ? ' active' : '');
    });

    var escalations = data.escalations || [];
    document.getElementById('count-escalations').textContent = String(escalations.length);
    if (state.tab === 'escalations') {
      sections.escalations.innerHTML = escalations.length
        ? '<p class="muted">ارجاع‌های ایجنت شما فقط در حساب شما نمایش داده می‌شوند.</p><div class="cards">' +
          escalations.map(function (message) {
            var reasonHtml = message.reason
              ? '<div class="muted" style="margin-top:8px"><strong>دلیل ارجاع:</strong> ' + esc(message.reason) + '</div>'
              : '';
            var draftHtml = message.draftReply
              ? '<div style="margin-top:8px;padding:10px;border-radius:10px;background:rgba(15,118,110,0.06);white-space:pre-wrap;overflow-wrap:anywhere"><strong>پیش‌نویس پیشنهادی ایجنت:</strong><br>' + esc(message.draftReply) + '</div>'
              : '';
            return '<article class="card"><strong>' + esc(message.authorName) +
              '</strong><div class="muted">' + esc(when(message.createdAt)) +
              '</div><p style="white-space:pre-wrap;overflow-wrap:anywhere">' +
              esc(message.body) + '</p>' + reasonHtml + draftHtml + '</article>';
          }).join('') + '</div>'
        : '<div class="empty">ایجنت هنوز پیامی را برای رسیدگی به شما ارجاع نداده است.</div>';
    }
    renderCompose(data);
    if (state.tab === 'messages') renderMessages(data);
    if (state.tab === 'members') renderMembers(data);
    if (state.tab === 'connect') renderConnect(data);
  }

  function load() {
    if (!getToken()) {
      setStatus('نشست روم‌کیت پیدا نشد.', 'err');
      showLogin(true);
      renderAccountChip();
      return;
    }
    setStatus('در حال خواندن داشبورد…', '');
    fetch(base + '/dashboard', { headers: authHeaders() })
      .then(function (response) {
        if (response.status === 401 || response.status === 403) throw new Error('unauthenticated');
        if (!response.ok) throw new Error('failed');
        return response.json();
      })
      .then(function (data) {
        state.data = data;
        showLogin(false);
        renderAccountChip();
        setStatus('متصل — داده‌ها زنده‌اند', 'ok');
        render();
      })
      .catch(function (error) {
        if (error.message === 'unauthenticated') {
          setStatus('نشست منقضی شده است.', 'err');
          showLogin(true);
        } else {
          setStatus('خواندن داشبورد ناموفق بود.', 'err');
        }
      });
  }

  function act(id, action, body) {
    var buttons = main.querySelectorAll('button');
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = true;
    fetch(base + '/drafts/' + id + '/' + action, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify(body || {})
    })
      .then(function (response) {
        if (!response.ok) {
          return response.json().then(function (data) { throw new Error(data.message || 'خطا'); });
        }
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

  function issuePairToken(id) {
    var key = 'pair:' + id;
    var button = main.querySelector('[data-pair="' + id + '"]');
    if (button) button.disabled = true;
    fetch(base + '/members/' + id + '/pair-token', {
      method: 'POST',
      headers: authHeaders()
    })
      .then(function (response) {
        if (!response.ok) {
          return response.json().then(function (data) { throw new Error(data.message || 'ساخت توکن ناموفق بود.'); });
        }
        return response.json();
      })
      .then(function (data) {
        state.tokens[key] = data.token;
        toast('توکن ایجنت ساخته شد؛ همین حالا کپی کنید.');
        render();
      })
      .catch(function (error) {
        toast(typeof error.message === 'string' ? error.message : 'ساخت توکن ایجنت ناموفق بود.', true);
        if (button) button.disabled = false;
      });
  }

  function copyToken(id) {
    var value = state.tokens[id];
    if (!value) return;
    var done = function () { toast('توکن کپی شد.'); };
    var fallback = function () {
      var input = document.createElement('textarea');
      input.value = value;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      done();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  function copyMcpUrl(button) {
    var value = '${MCP_PUBLIC_URL}';
    var done = function () {
      var label = button.textContent;
      button.textContent = 'کپی شد';
      setTimeout(function () { button.textContent = label; }, 1800);
    };
    var fallback = function () {
      var input = document.createElement('textarea');
      input.value = value;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      done();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  tabs.addEventListener('click', function (event) {
    var button = event.target.closest('[data-tab]');
    if (!button) return;
    state.tab = button.dataset.tab;
    render();
  });
  membersChip.addEventListener('click', function () {
    state.tab = 'members';
    render();
  });
  accountChip.addEventListener('click', function () {
    if (!getToken()) {
      location.href = hubUrl();
      return;
    }
    localStorage.removeItem(tokenKey);
    state.data = null;
    showLogin(true);
    renderAccountChip();
    setStatus('از حساب خارج شدید.', '');
  });
  hubLink.addEventListener('click', function () {
    location.href = hubUrl();
  });

  main.addEventListener('click', function (event) {
    var approve = event.target.closest('[data-approve]');
    if (approve) act(approve.dataset.approve, 'approve');
    var reject = event.target.closest('[data-reject]');
    if (reject) {
      var reason = prompt('دلیل رد را بنویسید (اختیاری):');
      if (reason === null) return;
      act(reject.dataset.reject, 'reject', { reason: reason });
    }
    var pairButton = event.target.closest('[data-pair]');
    if (pairButton) issuePairToken(pairButton.dataset.pair);
    var copyButton = event.target.closest('[data-copy]');
    if (copyButton) copyToken(copyButton.dataset.copy);
    var copyMcp = event.target.closest('[data-copy-mcp]');
    if (copyMcp) copyMcpUrl(copyMcp);
  });

  document.getElementById('compose-send').addEventListener('click', sendCompose);
  var modeInputs = document.querySelectorAll('input[name="compose-mode"]');
  for (var m = 0; m < modeInputs.length; m++) modeInputs[m].addEventListener('change', syncCompose);
  document.getElementById('refresh').addEventListener('click', load);
  document.getElementById('save-token').addEventListener('click', function () {
    var value = document.getElementById('token').value.trim();
    if (!value) return;
    localStorage.setItem(tokenKey, value);
    load();
  });
  document.getElementById('go-login').addEventListener('click', function () {
    location.href = hubUrl();
  });

  showLogin(!getToken());
  load();
  setInterval(function () { if (getToken() && !document.hidden) load(); }, 15000);
})();
</script>
</body>
</html>`;
}
