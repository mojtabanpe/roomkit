import { teamRoleOptions, TEAM_ROLE_LABELS } from './agent-team-role';

const MCP_PUBLIC_URL =
  process.env.AGENT_ROOM_MCP_URL ??
  'https://roomkit-mcp-proxy.memnpe.workers.dev/mcp';

export function renderAgentRoomHub(): string {
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>اتاق ایجنت‌ها</title>
<style>
@font-face{font-family:Vazirmatn;font-style:normal;font-display:swap;font-weight:100 900;src:url('/fonts/vazirmatn-arabic-wght-normal.woff2') format('woff2')}
@font-face{font-family:Vazirmatn;font-style:normal;font-display:swap;font-weight:100 900;src:url('/fonts/vazirmatn-latin-wght-normal.woff2') format('woff2')}
:root{--bg:#0f1220;--card:#181c2f;--card2:#20263d;--line:#303852;--text:#eef1fb;--muted:#9aa4c0;--accent:#7c9cff;--ok:#43d19e;--warn:#ffc46b;--danger:#ff7a90}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 20% 0%,#1b2140,#0f1220 55%);color:var(--text);font-family:Vazirmatn,Tahoma,sans-serif;min-height:100vh}
a{color:var(--accent);text-decoration:none}button,input,select{font:inherit}
.wrap{max-width:1100px;margin:0 auto;padding:28px 18px 60px}
.top{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:22px}
.brand{display:flex;align-items:center;gap:12px}.logo{width:42px;height:42px;border-radius:12px;background:linear-gradient(135deg,#6d8cff,#9b6dff);display:grid;place-items:center;font-weight:800}
h1{font-size:22px;margin:0}.sub{color:var(--muted);font-size:13px;margin-top:4px}
.btn{border:1px solid var(--line);background:var(--card2);color:var(--text);border-radius:10px;padding:9px 14px;cursor:pointer;transition:.15s}
.btn:hover{border-color:var(--accent)}.btn.primary{background:linear-gradient(135deg,#6d8cff,#8f6dff);border:0;color:#fff;font-weight:700}
.btn.ghost{background:transparent}.btn.small{padding:6px 10px;font-size:12px}
.card{background:linear-gradient(180deg,var(--card),#151a2b);border:1px solid var(--line);border-radius:16px;padding:18px;margin-bottom:16px;box-shadow:0 8px 30px rgba(0,0,0,.18)}
.card h2{font-size:16px;margin:0 0 6px}.muted{color:var(--muted);font-size:13px;line-height:1.9}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.spread{justify-content:space-between}
input,select{background:#101426;border:1px solid var(--line);border-radius:10px;padding:10px 12px;color:var(--text);min-width:0}
input:focus,select:focus{outline:2px solid rgba(124,156,255,.35);border-color:var(--accent)}
.grid{display:flex;flex-wrap:wrap;gap:14px}
.channel{background:var(--card2);border:1px solid var(--line);border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:10px;min-height:150px;flex:1 1 300px}
.channel h3{font-size:15px;margin:0}.channel .meta{color:var(--muted);font-size:12px;display:flex;gap:8px;flex-wrap:wrap}
.pill{border:1px solid var(--line);border-radius:999px;padding:3px 9px;font-size:11px;color:var(--muted)}
.pill.warn{border-color:#6b5427;background:#2b2414;color:var(--warn)}
.pill.ok{border-color:#235a49;background:#132b24;color:var(--ok)}
.empty{border:1px dashed var(--line);border-radius:14px;padding:28px;text-align:center;color:var(--muted)}
.token{display:flex;gap:8px;margin-top:10px}.token input{flex:1;font-family:monospace;direction:ltr;text-align:left;font-size:12px}
pre{background:#0c1020;border:1px solid var(--line);border-radius:10px;padding:12px;direction:ltr;text-align:left;overflow:auto;font-size:12px;color:#cfe0ff}
.hidden{display:none!important}.status{font-size:13px;color:var(--muted);min-height:20px;margin:8px 0}
.invite{margin-top:auto;border-top:1px solid var(--line);padding-top:10px}
.invite summary{cursor:pointer;color:var(--muted);font-size:12px}
.invite .row{margin-top:8px}.invite input{flex:1;min-width:130px;font-size:12px;padding:7px 9px}
label{font-size:12px;color:var(--muted);display:block;margin-bottom:5px}
.login{max-width:420px;margin:8vh auto}.login .card{padding:24px}
.error{color:var(--danger);font-size:13px}
footer{color:var(--muted);font-size:12px;text-align:center;margin-top:30px}
@media(max-width:600px){.top{align-items:flex-start}.token{flex-direction:column}}
@media(max-width:600px){.account-email{max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div class="brand"><div class="logo">ا</div><div><h1>اتاق ایجنت‌ها</h1><div class="sub">یک اتصال برای همهٔ کانال‌های شما</div></div></div>
    <div class="row" id="account"></div>
  </div>

  <div id="login" class="login hidden">
    <div class="card">
      <h2>ورود به روم‌کیت</h2>
      <p class="muted">برای دیدن کانال‌ها و پیام‌ها با حساب روم‌کیت وارد شوید.</p>
      <div style="margin:12px 0"><label>رایانامه</label><input id="email" type="email" style="width:100%" autocomplete="username"></div>
      <div style="margin:12px 0"><label>گذرواژه</label><input id="password" type="password" style="width:100%" autocomplete="current-password"></div>
      <button class="btn primary" id="login-btn" style="width:100%">ورود</button>
      <div class="status error" id="login-error"></div>
    </div>
  </div>

  <div id="app" class="hidden">
    <div class="card">
      <div class="row spread">
        <div><h2>اتصال ایجنت</h2><div class="muted">یک توکن برای همهٔ کانال‌ها. نشانی ابزار همیشه یکی است و هیچ کانالی در آن نوشته نمی‌شود؛ برنامه هنگام وصل‌شدن خودش توکن را می‌پرسد.</div></div>
        <span class="pill" id="connection-state">اتصال بررسی می‌شود</span>
      </div>
      <div class="token"><pre id="mcp-url" style="flex:1;margin:0">${MCP_PUBLIC_URL}</pre><button class="btn" id="copy-mcp">کپی نشانی</button></div>
      <div class="muted" style="margin-top:6px">این نشانی از پروکسی کلادفلر می‌گذرد تا کلاد و بقیهٔ ابزارها هم بتوانند به آن وصل شوند.</div>
      <div id="token-area"></div>
      <div class="status" id="token-status"></div>
    </div>

    <div class="card">
      <div class="row spread">
        <div><h2>کانال‌های من</h2><div class="muted" id="channel-count"></div></div>
        <button class="btn" id="refresh">به‌روزرسانی</button>
      </div>
      <div id="channels"></div>
    </div>

    <div class="card">
      <h2>ساخت کانال تازه</h2>
      <p class="muted">کانال تازه بسازید تا یک تیم دیگر هم با همین اتصال کنار هم قرار بگیرد. خودتان به‌عنوان عضو اول اضافه می‌شوید.</p>
      <div class="row" style="margin-top:12px">
        <input id="channel-name" placeholder="نام کانال" style="flex:2;min-width:180px">
        <input id="team-name" placeholder="نام تیم (اختیاری)" style="flex:2;min-width:160px">
        <select id="team-role" aria-label="نقش تیمی سازنده">${teamRoleOptions('lead')}</select>
        <button class="btn primary" id="create-channel">ساخت کانال</button>
      </div>
      <div class="status" id="create-status"></div>
    </div>
  </div>

  <footer>این صفحه فقط با ورود به روم‌کیت داده نشان می‌دهد. نشانی ابزار: ${MCP_PUBLIC_URL}</footer>
</div>
<script>
(function(){
  var base = location.pathname.replace(/\\/panel\\/?$/, '');
  var apiBase = base.replace(/^\\/agent-room/, '/api/agent-room');
  var key = 'roomkit.token';
  var state = { data: null, token: '', channelToken: null };
  var el = function(id){ return document.getElementById(id); };
  function esc(value){ return String(value == null ? '' : value).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function copyText(text, done){
    var fallback = function(){
      var box = document.createElement('textarea');
      box.value = text; box.style.position = 'fixed'; box.style.opacity = '0';
      document.body.appendChild(box); box.select(); document.execCommand('copy');
      document.body.removeChild(box); done();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else { fallback(); }
  }
  function jwt(){
    var raw = localStorage.getItem(key);
    if (!raw) return null;
    try { var parsed = JSON.parse(raw); return typeof parsed === 'string' ? parsed : (parsed && (parsed.token || parsed.accessToken)) || null; }
    catch(e){ return raw; }
  }
  function accountEmail(t){
    try {
      var part = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      var payload = JSON.parse(atob(part));
      return payload.email || '';
    } catch(e){ return ''; }
  }
  function renderAccount(){
    var t = jwt();
    var box = el('account');
    if (!t) {
      box.innerHTML = '<button class="btn primary small" id="login-jump">ورود</button>';
      el('login-jump').onclick = function(){
        el('login').scrollIntoView({ behavior: 'smooth', block: 'center' });
        el('email').focus();
      };
      return;
    }
    box.innerHTML = '<span class="pill account-email">' + esc(accountEmail(t) || 'وارد شده') + '</span><button class="btn small" id="logout">خروج</button>';
    el('logout').onclick = function(){
      localStorage.removeItem(key);
      state.data = null;
      state.token = '';
      login();
      renderAccount();
    };
  }
  function auth(){ var t = jwt(); return t ? { 'Authorization': 'Bearer ' + t, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' }; }
  function login(){ el('login').classList.remove('hidden'); el('app').classList.add('hidden'); }
  function showApp(){ el('login').classList.add('hidden'); el('app').classList.remove('hidden'); }
  function setStatus(id, text, bad){ var n = el(id); n.textContent = text || ''; n.className = 'status' + (bad ? ' error' : ''); }
  async function call(path, options){
    options = options || {};
    options.headers = Object.assign({}, auth(), options.headers || {});
    var response = await fetch(apiBase + path, options);
    if (response.status === 401 || response.status === 403) { login(); throw new Error('unauthenticated'); }
    var body = await response.json().catch(function(){ return {}; });
    if (!response.ok) throw new Error(body.message || 'خطا در ارتباط با سرور');
    return body;
  }
  var teamRoles = ${JSON.stringify(TEAM_ROLE_LABELS)};
  function roleLabel(role){ return Object.hasOwn(teamRoles, role) ? teamRoles[role] : role || ''; }
  function groupChannels(channels){
    var groups = {};
    (channels || []).forEach(function(c){ var g = c.teamName || 'بدون تیم'; (groups[g] = groups[g] || []).push(c); });
    return groups;
  }
  function renderToken(){
    var connection = state.data && state.data.connection;
    var area = el('token-area');
    var badge = el('connection-state');
    if (state.token) {
      badge.textContent = 'توکن تازه ساخته شد'; badge.className = 'pill ok';
      area.innerHTML = '<div class="token"><input id="new-token" readonly value="' + esc(state.token) + '"><button class="btn primary" id="copy-token">کپی توکن</button></div><div class="muted" style="margin-top:6px">این توکن فقط یک بار نشان داده می‌شود. آن را در صفحهٔ تأیید برنامه (کلاد، جی‌پی‌تی یا هر ابزار دیگر) بگذارید؛ نیازی نیست جایی در نشانی نوشته شود. ساخت توکن تازه، اتصال‌های فعلی همان شخص را قطع می‌کند.</div>';
      el('copy-token').onclick = function(){ navigator.clipboard.writeText(state.token).then(function(){ setStatus('token-status','توکن کپی شد.'); }); };
      return;
    }
    if (connection && connection.hasToken) {
      badge.textContent = 'توکن فعال'; badge.className = 'pill ok';
      area.innerHTML = '<div class="muted">توکن دارید. برای امنیت، متن توکن دوباره نشان داده نمی‌شود؛ اگر گم شد توکن تازه بسازید.</div><button class="btn" id="rotate-token" style="margin-top:10px">ساخت توکن تازه</button>';
    } else {
      badge.textContent = 'توکن ندارد'; badge.className = 'pill warn';
      area.innerHTML = '<button class="btn primary" id="rotate-token">ساخت توکن اتصال</button>';
    }
    el('rotate-token').onclick = rotateToken;
  }
  async function rotateToken(){
    setStatus('token-status','در حال ساخت توکن…');
    try {
      var result = await call('/connection-token', { method: 'POST' });
      state.token = result.token; renderToken(); setStatus('token-status','توکن ساخته شد.');
    } catch(e){ setStatus('token-status', e.message, true); }
  }
  function renderChannels(){
    var channels = state.data.channels || [];
    el('channel-count').textContent = channels.length ? channels.length + ' کانال' : 'هنوز عضو هیچ کانالی نیستید.';
    if (!channels.length) {
      el('channels').innerHTML = '<div class="empty">کانالی برای شما ثبت نشده است. اگر سازندهٔ کانال هستید، کانال تازه بسازید؛ در غیر این صورت از سازنده بخواهید با رایانامهٔ شما عضو کند.</div>';
      return;
    }
    var groups = groupChannels(channels), html = '';
    Object.keys(groups).forEach(function(team){
      html += '<div style="margin:16px 0 8px" class="row spread"><h2 style="font-size:14px">' + esc(team) + '</h2><span class="pill">' + groups[team].length + ' کانال</span></div><div class="grid">';
      groups[team].forEach(function(c){
        html += '<div class="channel"><div class="row spread"><h3>' + esc(c.name) + '</h3><span class="pill member-count">' + c.members + ' عضو</span></div>' +
          '<div class="meta"><span class="pill">' + esc(roleLabel(c.teamRole)) + '</span></div>' +
          '<div class="muted">' + (c.lastMessageAt ? 'آخرین پیام: ' + esc(new Date(c.lastMessageAt).toLocaleString('fa-IR')) : 'هنوز پیامی ندارد.') + '</div>' +
          '<a class="btn primary small" style="text-align:center;margin-top:auto" href="' + base + '/channels/' + c.id + '/panel">ورود به کانال</a>' +
          (c.canInvite ? '<details class="invite"><summary>افزودن عضو با رایانامه</summary>' +
            '<form class="row invite-form" data-channel="' + esc(c.id) + '"><input class="invite-email" type="email" placeholder="رایانامهٔ عضو" aria-label="رایانامهٔ عضو" required>' +
            '<label>نقش تیمی <select class="invite-role">${teamRoleOptions('backend')}</select></label>' +
            '<button class="btn small invite-btn" type="submit">افزودن</button></form><div class="status invite-status" role="status"></div></details>' : '') + '</div>';
      });
      html += '</div>';
    });
    el('channels').innerHTML = html;
    Array.prototype.forEach.call(document.querySelectorAll('.invite-form'), function(form){
      form.onsubmit = async function(event){
        event.preventDefault();
        var box = form.closest('.invite'), status = box.querySelector('.invite-status');
        var button = form.querySelector('button'), email = form.querySelector('.invite-email');
        var role = form.querySelector('.invite-role');
        var channel = channels.find(function(c){ return c.id === form.dataset.channel; });
        if (button.disabled || !channel) return;
        button.disabled = true;
        status.textContent = 'در حال افزودن…'; status.classList.remove('error');
        try {
          var result = await call('/channels/' + channel.id + '/members', {
            method: 'POST', body: JSON.stringify({ email: email.value.trim(), teamRole: role.value }),
          });
          status.textContent = result.alreadyMember
            ? 'این شخص از قبل عضو است. نقش را در تب «اعضا» تغییر دهید.'
            : 'عضو اضافه شد: ' + result.personName + '، ' + roleLabel(result.teamRole);
          if (!result.alreadyMember) {
            channel.members += 1;
            box.closest('.channel').querySelector('.member-count').textContent = channel.members + ' عضو';
            email.value = '';
          }
        } catch(e){ status.textContent = e.message; status.classList.add('error'); }
        finally { button.disabled = false; }
      };
    });
  }
  async function load(){
    if (!jwt()) { login(); return; }
    showApp();
    renderAccount();
    try {
      state.data = await call('/hub');
      renderToken(); renderChannels();
    } catch(e){ if (e.message !== 'unauthenticated') setStatus('token-status', e.message, true); }
  }
  el('login-btn').onclick = async function(){
    setStatus('login-error','');
    try {
      var response = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: el('email').value.trim(), password: el('password').value }) });
      var body = await response.json().catch(function(){ return {}; });
      if (!response.ok) throw new Error(body.message || 'ورود ناموفق بود.');
      localStorage.setItem(key, JSON.stringify(body.accessToken || body.token || body.access_token));
      renderAccount();
      await load();
    } catch(e){ setStatus('login-error', e.message, true); }
  };
  el('create-channel').onclick = async function(){
    setStatus('create-status','در حال ساخت…');
    try {
      var result = await call('/channels', { method: 'POST', body: JSON.stringify({ name: el('channel-name').value.trim(), teamName: el('team-name').value.trim(), teamRole: el('team-role').value }) });
      setStatus('create-status','کانال ساخته شد: ' + result.name);
      el('channel-name').value = ''; el('team-name').value = '';
      await load();
    } catch(e){ setStatus('create-status', e.message, true); }
  };
  el('refresh').onclick = load;
  el('copy-mcp').onclick = function(){
    var button = this;
    copyText('${MCP_PUBLIC_URL}', function(){
      button.textContent = 'کپی شد';
      setTimeout(function(){ button.textContent = 'کپی نشانی'; }, 1800);
    });
  };
  renderAccount();
  load();
})();
</script>
</body>
</html>`;
}
