import { api, setUnauthorizedHandler } from './api.js';
import { esc, fmtStamp, coName, yes, no, toast, confirmSheet, ICONS, addPasswordToggles, busy } from './util.js';
import { renderUsers, renderHistory, renderProfile, kindText } from './views.js';
import { openInstallGuide, offerInstallBar } from './install.js';
import { maybeShowTour } from './onboarding.js';
import { uploadsView, wireUploads } from './uploads.js';
import { renderFormEdit } from './formedit.js';

const app = document.getElementById('app');
let me = null;          // the logged-in user
let meta = null;        // roles + companies + kinds
let state = null;       // /api/state answer
let selected = null;    // chosen company (officer / מג״ד)
let tab = 'round';      // round | profile, and for the מג״ד also users | history
let pendingCount = 0;   // מג״ד: registrations waiting for a permission
let events = null;

setUnauthorizedHandler(() => { me = null; stopEvents(); renderLogin(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// ---------- boot ----------
(async function boot() {
  meta = await api.get('/api/meta');
  try { me = (await api.get('/api/auth/me')).user; } catch { me = null; }
  if (me) await enter(); else await renderLogin();
  hideSplash();
})().catch(() => hideSplash());

/**
 * Opening animation.
 *  - The pen follows the signature exactly: every frame it is placed at the point the signature has reached
 *    (read from the signature's own draw animation), so the two never drift apart, however late it starts.
 *  - It closes when its last step (the pen lifting) has finished AND the app is ready — or at once on a tap.
 */
const splash = document.getElementById('splash');
let splashAnimDone = false, appReady = false;
function closeSplash() {
  if (!splash?.isConnected || splash.classList.contains('out')) return;
  splash.classList.add('out');
  setTimeout(() => splash.remove(), 400);
}
function hideSplash() {
  appReady = true;
  if (!splash) return;
  if (document.documentElement.classList.contains('no-splash') || matchMedia('(prefers-reduced-motion: reduce)').matches) { splash.remove(); return; }
  if (splashAnimDone) setTimeout(closeSplash, 250);
}
if (splash && !document.documentElement.classList.contains('no-splash') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const sig = splash.querySelector('.sp-sig');
  const pen = splash.querySelector('.sp-pen');
  const total = sig.getTotalLength();
  const follow = () => {
    if (!splash.isConnected) return;
    const left = parseFloat(getComputedStyle(sig).strokeDashoffset) || 0;   // 1 → 0 while it draws
    const pt = sig.getPointAtLength(Math.min(1, Math.max(0, 1 - left)) * total);
    pen.setAttribute('transform', `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)})`);
    requestAnimationFrame(follow);
  };
  follow();
  splash.querySelector('.sp-lift').addEventListener('animationend', () => {
    splashAnimDone = true;
    if (appReady) setTimeout(closeSplash, 250);
  });
  setTimeout(() => { splashAnimDone = true; if (appReady) closeSplash(); }, 6000);   // safety net
  splash.addEventListener('click', closeSplash);
}

// An officer gets one "חתימות <area>" tab per area he holds (e.g. חתימות תקשוב, חתימות הדרכה).
const signTabs = () => (me.kind === 'officer' ? (me.role_keys || []).map((k) => `sign-${k}`) : []);
const isHQ = () => me.kind === 'admin' || me.kind === 'office';   // מג״ד or לשכה
const TABS = () => (isHQ() ? ['round', 'users', 'history', 'form', 'profile']
  : me.kind === 'officer' ? [...signTabs(), ...(viewsTab() ? ['view'] : []), ...(me.can_manage_users ? ['users'] : []), 'profile'] : ['round', 'profile']);
function viewsTab() { return me.kind === 'officer' && (me.view_companies || []).length > 0; }
const homeTab = () => (me.kind === 'officer' && signTabs().length ? signTabs()[0] : 'round');
const isRoundTab = (t) => t === 'round' || t.startsWith('sign-');
let officerWeek = null;   // officer: a past week the מג״ד reopened, chosen above the company list (null = this week)
let editData = null;      // מג״ד: the past week being edited
function tabFromHash() {
  const t = location.hash.replace('#/', '') || homeTab();
  if (isHQ() && /^edit-\d+$/.test(t)) return t;
  return TABS().includes(t) ? t : homeTab();
}
window.addEventListener('hashchange', () => { if (!me) return; const t = tabFromHash(); if (t !== tab) { tab = t; show({ loading: true }); } });

async function enter() {
  if (me.must_change_password) return renderSetPassword();
  selected = null;
  tab = tabFromHash();
  await show({ loading: true });
  startEvents();
  maybeShowTour(me);
}

const ctx = {
  get user() { return me; },
  get meta() { return meta; },
  setUser(u) { me = u; },
  setState(s) { if (s) state = s; },
  shell: (html) => shell(html),
  reenter: () => enter(),
};

/** Draw the current tab (fetching what it needs). */
async function show({ loading = false } = {}) {
  if (loading) skeleton();
  if (me.can_manage_users) pendingCount = (await api.get('/api/users').catch(() => ({ users: [] }))).users.filter((u) => u.kind === 'pending' && u.active).length;
  if (tab === 'profile') return renderProfile(ctx);
  if (tab === 'users') return renderUsers(ctx);
  if (tab === 'history') return renderHistory(ctx);
  if (tab === 'form') return renderFormEdit(ctx);
  if (tab === 'view') return renderView();
  if (tab.startsWith('edit-')) return renderEdit(Number(tab.slice(5)));
  return refresh();
}
/**
 * While a screen loads: grey outlines of what is coming (company cards, rows), with a soft shimmer,
 * instead of an empty screen. Replaced as soon as the data arrives.
 */
function skeleton() {
  const line = (w, h = 14) => `<i class="sk" style="width:${w};height:${h}px"></i>`;
  const list = tab === 'users' || tab === 'history' || tab === 'form';
  const body = list
    ? `<div class="sk-wrap">${line('45%', 26)}${line('30%')}${Array.from({ length: 5 }, () => `<div class="sk-card">${line('55%', 16)}${line('35%')}<div class="sk-row">${line('90px', 34)}${line('90px', 34)}</div></div>`).join('')}</div>`
    : `<div class="split sk-wrap">
        <div class="sk-cos">${line('40%')}${'<div class="sk-co"><i class="sk" style="width:70%;height:14px"></i><i class="sk" style="width:50%;height:11px"></i></div>'.repeat(me.kind === 'company' ? 0 : 11)}</div>
        <section class="panel sk-panel">${line('50%', 34)}${line('35%')}${Array.from({ length: 4 }, () => `<div class="sk-item">${line('60%', 15)}${line('70px', 32)}</div>`).join('')}</section>
      </div>`;
  shell(`<div aria-hidden="true">${body}</div>`);
  app.setAttribute('aria-busy', 'true');
}
const roleLabel = (k) => meta.roles.find((r) => r.key === k)?.label || k;

let openAreas = new Set();   // areas the user opened: they stay open across live refreshes (nothing opens by itself)
const wireAreas = () => app.querySelectorAll('details.area').forEach((d) => d.addEventListener('toggle', () => { if (d.open) openAreas.add(d.dataset.area); else openAreas.delete(d.dataset.area); }));
let noteDraft = { key: null, text: '' };   // an officer's unsaved note survives the live refresh
async function refresh() {
  state = await api.get(`/api/state${me.kind === 'officer' && officerWeek ? `?round=${officerWeek}` : ''}`);
  if (officerWeek && state.round?.id !== officerWeek) officerWeek = null;   // that week was locked again
  render();
}

/**
 * Live updates by polling (works on serverless hosting): every 10 seconds, while the screen is visible, ask
 * the server for its change counter, and reload only when it moved. My own account is re-read too, so a
 * pending user's screen switches soon after the מג״ד gives a permission (and a removed one, back).
 */
// Every 15 s while someone is using the screen; once a minute after 5 minutes without a touch/click/key, so a
// screen left open all day stays well inside the free hosting quota.
const POLL_MS = 15000, IDLE_POLL_MS = 60000, IDLE_AFTER_MS = 5 * 60000;
let lastVersion = null, lastActive = Date.now(), lastPoll = 0;
for (const ev of ['pointerdown', 'keydown', 'scroll']) {
  window.addEventListener(ev, () => {
    const wasIdle = Date.now() - lastActive > IDLE_AFTER_MS;
    lastActive = Date.now();
    if (wasIdle && me) poll(true);   // back from idle: catch up at once
  }, { passive: true, capture: true });
}
async function poll(force = false) {
  if (!me || document.visibilityState !== 'visible') return;
  const idle = Date.now() - lastActive > IDLE_AFTER_MS;
  if (!force && idle && Date.now() - lastPoll < IDLE_POLL_MS) return;
  lastPoll = Date.now();
  let v;
  try { v = (await api.get('/api/version')).version; } catch { return; }
  if (lastVersion === null) { lastVersion = v; return; }
  if (v === lastVersion) return;
  lastVersion = v;
  await onChange();
}
function startEvents() {
  stopEvents();
  lastVersion = null;
  poll(true);
  events = setInterval(() => poll(), POLL_MS);
}
async function onChange() {
  {
    if (!me) return;
    let fresh;
    try { fresh = (await api.get('/api/auth/me')).user; } catch { return; }
    const kindChanged = fresh.kind !== me.kind || (fresh.role_keys || []).join() !== (me.role_keys || []).join() || fresh.company_key !== me.company_key;
    me = fresh;
    if (kindChanged) {
      toast(me.kind === 'pending' ? 'ההרשאה שלך הוסרה' : `קיבלת הרשאה: ${kindText(me)}`, 'ok');
      return enter();
    }
    if (isRoundTab(tab)) return show().catch(() => {});   // also updates the "pending" badge
    if (tab === 'users' && !document.querySelector('dialog[open]')) return renderUsers(ctx);
    if (tab.startsWith('edit-')) return renderEdit(Number(tab.slice(5)));
    if (tab === 'view') return renderView();
    if (tab === 'form' && !document.querySelector('dialog[open]')) return renderFormEdit(ctx);
  }
}
function stopEvents() { if (events) clearInterval(events); events = null; }
// a phone coming back from the background: catch up at once
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && me) { lastActive = Date.now(); poll(true); } });

// ---------- after a password reset: choose your own password before anything else ----------
function renderSetPassword() {
  stopEvents();
  app.removeAttribute('aria-busy');
  app.innerHTML = `
    <div class="landing">
      <img class="landing-logo" src="/icons/logo.png" alt="">
      <h1>בחרו סיסמה חדשה</h1>
      <div class="auth-card">
        <p class="setpw-lead">🔒 קיבלת סיסמה זמנית. כדי להמשיך, בחר/י סיסמה משלך.</p>
        <form novalidate>
          <div class="form-error" hidden></div>
          <div class="field"><label for="f-pw">סיסמה חדשה</label>
            <input id="f-pw" name="password" type="password" autocomplete="new-password" required>
            <span class="hint">לפחות 8 תווים</span></div>
          <div class="field"><label for="f-pw2">אימות סיסמה</label>
            <input id="f-pw2" name="password2" type="password" autocomplete="new-password" required></div>
          <button class="btn btn-primary btn-big btn-block" type="submit">שמירה והמשך</button>
        </form>
        <p class="small muted" style="margin:.8rem 0 0;text-align:center">${esc(me.full_name)} · <button type="button" class="link-btn" data-logout>יציאה</button></p>
      </div>
    </div>`;
  const form = app.querySelector('form');
  const err = form.querySelector('.form-error');
  const showErr = (m) => { err.textContent = m; err.hidden = false; err.setAttribute('role', 'alert'); };
  addPasswordToggles(form);
  form.querySelector('#f-pw').focus();
  app.querySelector('[data-logout]').addEventListener('click', async () => {
    await api.post('/api/auth/logout').catch(() => {});
    me = null; location.hash = ''; renderLogin();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    err.hidden = true;
    const pw = form.password.value, pw2 = form.password2.value;
    if (pw.length < 8) return showErr('סיסמה חייבת להכיל לפחות 8 תווים');
    if (pw !== pw2) return showErr('הסיסמאות אינן תואמות');
    return busy(form.querySelector('[type=submit]'), async () => {
      try {
        me = (await api.post('/api/auth/set-password', { new_password: pw })).user;
        toast('הסיסמה נשמרה ✓', 'ok');
        await enter();
      } catch (ex) { showErr(ex.message); }
    });
  });
}

// ---------- login / register (like תיאומון: full name is the login name) ----------
async function renderLogin(mode = 'login') {
  app.removeAttribute('aria-busy');
  const setupOpen = (await api.get('/api/setup/status').catch(() => ({ open: false }))).open;
  const reg = mode === 'register';
  app.innerHTML = `
    <div class="landing" id="main">
      <img class="landing-logo" src="/icons/logo.png" alt="">
      <h1>טופס טיולים</h1>
      <div class="auth-card">
        <div class="auth-tabs" role="tablist">
          <button type="button" role="tab" class="auth-tab" aria-selected="${!reg}" data-go="login">${ICONS.login}<span>כניסה</span></button>
          <button type="button" role="tab" class="auth-tab" aria-selected="${reg}" data-go="register">${ICONS.plus}<span>משתמש חדש</span></button>
        </div>
        <form novalidate>
          <div class="form-error" hidden></div>
          <div class="field"><label for="f-name">שם מלא</label>
            <input id="f-name" name="full_name" type="text" autocomplete="${reg ? 'name' : 'username'}" required>
            ${reg ? '<span class="hint">השם המלא הוא גם שם הכניסה שלך</span>' : ''}</div>
          ${reg ? `<div class="field"><label for="f-phone">טלפון</label>
            <input id="f-phone" name="phone" type="tel" inputmode="numeric" autocomplete="tel" maxlength="12" placeholder="05XXXXXXXX" required>
            <span class="hint">10 ספרות</span></div>
          <fieldset class="field who-am-i">
            <legend>מי אני</legend>
            <div class="who-pick">
              <label><input type="radio" name="request_kind" value="officer"><span>קצין מטה</span></label>
              <label><input type="radio" name="request_kind" value="company"><span>משתמש פלוגתי</span></label>
              <label><input type="radio" name="request_kind" value="office"><span>לשכה</span></label>
            </div>
            <div data-req="officer" hidden>
              <span class="hint">סמנו את התחום שלכם (אפשר יותר מאחד)</span>
              <div class="area-pick">${meta.roles.filter((r) => !r.office).map((r) => `<label class="area-chk"><input type="checkbox" name="role_keys" value="${esc(r.key)}"><span>${esc(r.label)}</span></label>`).join('')}</div>
            </div>
            <div data-req="company" hidden>
              <label class="sr-only" for="f-co">פלוגה</label>
              <select id="f-co" name="company_key"><option value="">בחרו פלוגה…</option>${meta.companies.map((c) => `<option value="${esc(c)}">${esc(coName(c))}</option>`).join('')}</select>
            </div>
          </fieldset>` : ''}
          <div class="field"><label for="f-pw">סיסמה</label>
            <input id="f-pw" name="password" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" required>
            ${reg ? '<span class="hint">לפחות 8 תווים</span>' : ''}</div>
          ${reg ? `<div class="field"><label for="f-pw2">אימות סיסמה</label>
            <input id="f-pw2" name="password2" type="password" autocomplete="new-password" required></div>` : ''}
          ${reg && setupOpen ? `<details class="field"><summary class="small muted">יש לי קוד הקמה (מג״ד ראשון)</summary>
            <input id="f-code" name="setup_code" type="password" autocomplete="off" aria-label="קוד הקמה" style="margin-top:.5rem"></details>` : ''}
          <button class="btn btn-primary btn-big btn-block" type="submit">${reg ? 'הרשמה' : 'כניסה'}</button>
          ${reg ? '<p class="small muted" style="margin:.7rem 0 0;text-align:center">הבחירה שלך נשלחת כבקשה — המג״ד יאשר אותה לפני שתוכלו לחתום או לצפות.</p>' : ''}
        </form>
      </div>
      <div class="landing-links">
        <a class="landing-link" href="/help/">${ICONS.help} עזרה</a>
        <button type="button" class="landing-link" data-install-guide>${ICONS.phone} הוספה למסך הבית</button>
      </div>
    </div>`;
  const form = app.querySelector('form');
  const err = form.querySelector('.form-error');
  const showErr = (m) => { err.textContent = m; err.hidden = false; err.setAttribute('role', 'alert'); };
  addPasswordToggles(form);
  app.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => renderLogin(b.dataset.go)));
  app.querySelector('[data-install-guide]').addEventListener('click', openInstallGuide);
  form.querySelector('#f-name').focus();
  form.querySelectorAll('input[name=request_kind]').forEach((r) => r.addEventListener('change', () => {
    form.querySelectorAll('[data-req]').forEach((el) => { el.hidden = el.dataset.req !== r.value; });
  }));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    err.hidden = true;
    const fd = Object.fromEntries(new FormData(form));
    if (reg) {
      fd.phone = (fd.phone || '').replace(/[\s-]/g, '');
      if ((fd.full_name || '').trim().length < 2) return showErr('יש למלא שם מלא');
      if (!/^\d{10}$/.test(fd.phone)) return showErr('מספר טלפון חייב להכיל בדיוק 10 ספרות');
      if ((fd.password || '').length < 8) return showErr('סיסמה חייבת להכיל לפחות 8 תווים');
      if (fd.password !== fd.password2) return showErr('הסיסמאות אינן תואמות');
      delete fd.password2;
      fd.role_keys = [...form.querySelectorAll('input[name=role_keys]:checked')].map((c) => c.value);
      if (!fd.setup_code) {
        if (!fd.request_kind) return showErr('יש לבחור מי את/ה: קצין מטה, משתמש פלוגתי או לשכה');
        if (fd.request_kind === 'officer' && !fd.role_keys.length) return showErr('יש לסמן לפחות תחום אחד');
        if (fd.request_kind === 'company' && !fd.company_key) return showErr('יש לבחור פלוגה');
      }
    }
    return busy(form.querySelector('[type=submit]'), async () => {
      try {
        me = (await api.post(reg ? '/api/auth/register' : '/api/auth/login', fd)).user;
        location.hash = '';
        await enter();
        if (!reg) offerInstallBar();
      } catch (ex) { showErr(ex.message); }
    });
  });
}

// ---------- shell ----------
function shell(content) {
  const sub = kindText(me);
  const tabList = isHQ() ? [['round', 'השבוע'], ['users', 'משתמשים'], ['history', 'היסטוריה'], ['form', 'עריכת הטופס']]
    : me.kind === 'officer' ? [...(me.role_keys || []).map((k) => [`sign-${k}`, `חתימות ${roleLabel(k)}`]), ...(viewsTab() ? [['view', 'פלוגות באחריותי']] : []), ...(me.can_manage_users ? [['users', 'משתמשים']] : [])]
    : null;
  const tabs = tabList ? `
    <nav class="tabs" aria-label="מסכים">
      ${tabList.map(([k, l]) =>
        `<button class="tab" data-tab="${k}" ${tab === k || (k === 'history' && tab.startsWith('edit-')) ? 'aria-current="page"' : ''}>${l}${k === 'users' && pendingCount ? `<span class="badge" aria-label="${pendingCount} ממתינים">${pendingCount}</span>` : ''}</button>`).join('')}
    </nav>` : '';
  const noPhone = !me.phone && tab !== 'profile'
    ? '<div class="notice info">📱 חסר מספר טלפון בחשבון שלך. <a href="#/profile">להוספה בפרופיל</a></div>' : '';
  app.removeAttribute('aria-busy');
  app.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <a class="brand" href="#/round" style="color:inherit;text-decoration:none"><img src="/icons/logo.png" alt=""><span>טופס טיולים</span></a>
        ${weekPill()}
        <div class="spacer"></div>
        <a class="top-link" href="/help/" aria-label="עזרה">${ICONS.help}<span>עזרה</span></a>
        <a class="who" href="#/profile" title="הפרופיל שלי"><b>${esc(me.full_name)}</b><span>${esc(sub)}</span></a>
        <a class="top-link" href="#/profile" aria-label="הפרופיל שלי" ${tab === 'profile' ? 'aria-current="page"' : ''}>${ICONS.user}<span>פרופיל</span></a>
        <button class="top-link" data-logout aria-label="יציאה" style="cursor:pointer">${ICONS.logout}<span>יציאה</span></button>
      </header>
      ${tabs}
      <main id="main">${noPhone}${content}</main>
    </div>`;
  app.querySelector('[data-logout]').addEventListener('click', async () => {
    await api.post('/api/auth/logout').catch(() => {});
    me = null; stopEvents(); location.hash = ''; renderLogin();
  });
  app.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { location.hash = `#/${b.dataset.tab}`; }));
}

/** "שבוע 47" (or "סבב 3" for forms from before the weekly forms). */
/** "שבוע 53 · נשארו 4 ימים" in the top bar — this week's form closes Sunday at midnight (Israel). */
function weekPill() {
  const r = state?.round;
  if (!r || r.status !== 'open' || !r.ends_on) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  const today = Date.UTC(+p.year, +p.month - 1, +p.day);
  const [y, m, d] = r.ends_on.split('-').map(Number);
  const days = Math.round((Date.UTC(y, m - 1, d) - today) / 864e5) + 1;   // today counts
  if (days < 1) return '';
  const hours = 24 - Number(p.hour);
  const left = days > 1 ? `נשארו <b>${days} ימים</b>` : `יום אחרון · <b>${hours === 1 ? 'שעה אחרונה' : `עוד ${hours} שעות`}</b>`;
  return `<span class="week-pill ${days === 1 ? 'last' : ''}" title="הטופס של השבוע נסגר ביום ראשון ב־24:00"><i class="dot"></i>שבוע ${r.week} · ${left}</span>`;
}
const weekName = (r) => (r?.week ? `שבוע ${r.week}` : `סבב ${r?.number ?? ''}`);
const dm = (iso) => { const [, m, d] = iso.split('-'); return `${Number(d)}.${Number(m)}`; };
const weekDates = (r) => (r?.starts_on ? `${dm(r.starts_on)}–${dm(r.ends_on)}.${r.ends_on.slice(0, 4)}` : '');

/** Header of the weekly form. It opens by itself every Monday at 00:00 and closes when the week ends. */
function roundBar(round) {
  if (!round) return '<div class="notice">○ הטופס של השבוע נטען…</div>';
  const open = round.status === 'open';
  const text = open
    ? `<b>טופס ${esc(weekName(round))}</b> <span class="muted">· ${esc(weekDates(round))}</span>
       <div class="muted small">נפתח אוטומטית בכל יום שני ב־00:00 ומתאפס בסוף השבוע</div>`
    : `<b>${esc(weekName(round))} — נסגר 🔒</b> <span class="muted">${esc(weekDates(round))}</span>
       <div class="muted small">החתימות נעולות לצפייה</div>`;
  return `<div class="round-bar"><div class="rb-text">${text}</div></div>`;
}

function render() {
  if (state?.pending || me.kind === 'pending') return renderPending();
  if (me.kind === 'officer') return renderOfficer(tab.startsWith('sign-') ? tab.slice(5) : me.role_keys?.[0]);
  if (me.kind === 'company') return renderCompany();
  return renderAdmin();
}

// ---------- registered, waiting for the מג״ד ----------
function renderPending() {
  shell(`
    <div class="center-card">
      <section class="panel pending-hero">
        <div class="big-mark" aria-hidden="true">⏳</div>
        <h1 style="color:var(--navy)">נרשמת בהצלחה</h1>
        <p><b>${me.request ? 'הבקשה שלך ממתינה לאישור המג״ד.' : 'ממתין לשיוך על ידי המג״ד.'}</b><br>ברגע שהמג״ד יאשר, המסך הזה יתחלף לבד — אין צורך לרענן.</p>
        <dl class="kv" style="text-align:start;max-width:320px;margin:1rem auto 0">
          <dt>שם</dt><dd>${esc(me.full_name)}</dd>
          <dt>טלפון</dt><dd class="ltr">${esc(me.phone || '—')}</dd>
          ${me.request ? `<dt>ביקשת</dt><dd>${esc(me.request.kind === 'officer' ? `קצין מטה · ${me.request.label}` : me.request.label)}</dd>` : ''}
        </dl>
      </section>
      <section class="panel">
        <h2>בינתיים</h2>
        <div class="btn-row">
          <button class="btn" data-install-guide>${ICONS.phone} הוספה למסך הבית</button>
          <a class="btn" href="#/profile">${ICONS.user} עדכון פרטים</a>
          <a class="btn" href="/help/">${ICONS.help} עזרה</a>
        </div>
      </section>
    </div>`);
  app.querySelector('[data-install-guide]').addEventListener('click', openInstallGuide);
}

// ---------- staff officer: pick a company, sign the rows of my area ----------
const partial = (n, total) => `<span class="mark wait" aria-hidden="true">…</span><span class="st-wait">${n}/${total}</span>`;
const officerStatus = (c) => !c.applies ? '<span class="st-no">לא רלוונטי</span>'
  : c.done ? yes('חתמתי') : c.signed_count ? partial(c.signed_count, c.total) : no('טרם חתמתי');

function renderOfficer(areaKey) {
  const { round } = state;
  const area = state.areas?.find((a) => a.key === areaKey) || state.areas?.[0];
  if (!area) return renderPending();
  const { companies } = area;
  const open = round?.status === 'open' || !!round?.reopened;
  if (!selected || !companies.some((c) => c.company === selected)) {
    selected = (companies.find((c) => c.applies && !c.done) || companies.find((c) => c.applies) || companies[0]).company;
  }
  const cur = companies.find((c) => c.company === selected);
  const list = companies.map((c) => `
    <button class="co ${c.applies ? '' : 'na'}" data-co="${esc(c.company)}" aria-current="${c.company === selected}">
      <span class="co-name">${esc(coName(c.company))}${c.note ? ' <span class="note-badge" title="יש הערה">💬</span>' : ''}</span>
      <span class="co-st">${officerStatus(c)}</span>
    </button>`).join('');
  let body;
  if (!cur.applies) {
    body = `<p class="muted">התחום <b>${esc(area.label)}</b> לא רלוונטי ל${esc(coName(cur.company))}. אין כאן מה לחתום.</p>`;
  } else {
    const rows = cur.items.map((it) => `
      <li class="item-row ${it.signed ? 'signed' : ''} ${rowAnim(cur.company, it)}">
        <span class="item-name">${esc(it.label)}</span>
        ${it.signed
          ? `<span class="item-st">${yes('חתום')}<span class="role-by">${esc(it.signer_name)} · ${esc(fmtStamp(it.signed_at))}</span></span>${undoHere(cur.company, it.key, 'row')}`
          : `<button class="btn btn-sm btn-primary item-btn" data-item="${esc(it.key)}" ${open ? '' : 'disabled'}>חתום</button>`}
      </li>`).join('');
    const left = cur.total - cur.signed_count;
    const label = left === cur.total ? 'חתימה על כל השורות' : left === 1 ? 'חתימה על השורה שנשארה' : `חתימה על ${left} השורות שנשארו`;
    const allUndo = recent?.all && recent.company === cur.company && undoLeft() > 0;
    const all = allUndo
      ? `<div class="btn-sign done sign-undo"><span>✓ ${recent.items.length === 1 ? 'השורה נחתמה' : `${recent.items.length} שורות נחתמו`}</span>${undoButton()}</div>`
      : cur.done
      ? '<button class="btn-sign done" disabled>חתמתי על הכל ✓</button>'
      : `<button class="btn-sign" data-sign-all ${open ? '' : 'disabled'}>${label}</button>`;
    const dkey = `${area.key}|${cur.company}|${round?.id}`;
    const noteText = noteDraft.key === dkey ? noteDraft.text : (cur.note?.text || '');
    body = `
      <p class="sign-count">${cur.signed_count}/${cur.total} שורות נחתמו</p>
      <ul class="item-list">${rows}</ul>
      <div class="sign-all">${all}${open ? '' : '<p class="sign-meta">הטופס של השבוע הזה נסגר. טופס חדש ייפתח ביום שני ב־00:00</p>'}</div>
      <div class="note-edit">
        <label for="note-text"><b>💬 הערה ל${esc(coName(cur.company))}</b></label>
        <textarea id="note-text" maxlength="300" rows="3" placeholder="למשל: עוד לא שלחתם דוח צ׳" ${open ? '' : 'disabled'}>${esc(noteText)}</textarea>
        <div class="note-actions">
          <button type="button" class="btn btn-sm btn-primary" data-note-save ${open ? '' : 'disabled'}>שמירת הערה</button>
          ${cur.note ? `<button type="button" class="btn btn-sm btn-ghost" data-note-del ${open ? '' : 'disabled'}>מחיקת הערה</button>` : ''}
        </div>
        <p class="small muted">הפלוגה רואה את ההערה בטופס שלה. בשבוע הבא הטופס מתחיל בלי הערות.${cur.note ? ` נשמרה: ${esc(fmtStamp(cur.note.updated_at))}` : ''}</p>
      </div>`;
  }
  const weeks = state.weeks || [];
  const chooser = weeks.length > 1 ? `<div class="week-pick" role="tablist" aria-label="באיזה שבוע לחתום">${weeks.map((w) => `
      <button type="button" role="tab" class="week-tab ${w.status === 'open' ? '' : 'late'}" data-week="${w.id}" aria-selected="${w.id === round.id}">
        ${w.status === 'open' ? `השבוע · ${esc(weekName(w))}` : `${esc(weekName(w))} · פתוח לחתימה מאוחרת`}</button>`).join('')}</div>` : '';
  const lateNote = round?.reopened ? `<div class="notice">✍️ את/ה חותם/ת עכשיו ב<b>${esc(weekName(round))}</b>${round.starts_on ? ` (${esc(weekDates(round))})` : ''} — שבוע קודם שהמג״ד פתח לחתימה מאוחרת.</div>` : '';
  shell(`
    ${round && open ? '' : roundBar(round)}
    ${chooser}${lateNote}
    <div class="split">
      <nav class="co-list" aria-label="פלוגות"><h2>פלוגות${round ? ` · ${esc(weekName(round))}` : ''}</h2>${list}</nav>
      <section class="panel sign-panel" aria-live="polite">
        <h1 class="sign-co">${esc(coName(cur.company))}</h1>
        <p class="sign-role">חותם/ת בתור: <b>${esc(area.label)}</b></p>
        ${body}
        ${cur.applies ? uploadsView(state.uploads?.[cur.company], { title: 'קבצים שהפלוגה העלתה' }) : ''}
      </section>
    </div>`);
  app.querySelectorAll('[data-co]').forEach((b) => b.addEventListener('click', () => {
    selected = b.dataset.co; renderOfficer(area.key);
    if (matchMedia('(max-width: 760px)').matches) app.querySelector('.sign-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  app.querySelectorAll('[data-week]').forEach((b) => b.addEventListener('click', () => {
    const id = Number(b.dataset.week);
    officerWeek = weeks.find((w) => w.id === id)?.status === 'open' ? null : id;
    refresh().catch((ex) => toast(ex.message, 'error'));
  }));
  const sign = async (btn, extra, okText) => {
    btn.disabled = true;
    try {
      const r = await api.post('/api/sign', { company: cur.company, ...extra, ...(officerWeek ? { round_id: officerWeek } : {}) });
      startUndo(cur.company, r.items, r.undo_seconds || 10, officerWeek, extra.item === undefined);
      offerInstallBar();
    }
    catch (ex) { toast(ex.message, 'error'); }
    await refresh();
  };
  app.querySelectorAll('[data-item]').forEach((b) => b.addEventListener('click', () => sign(b, { item: b.dataset.item }, 'נחתם ✓')));
  wireUndo();
  const dkey = `${area.key}|${cur.company}|${round?.id}`;
  const ta = app.querySelector('#note-text');
  ta?.addEventListener('input', () => { noteDraft = { key: dkey, text: ta.value }; });
  const saveNote = async (btn, text, okText) => {
    btn.disabled = true;
    try {
      await api.post('/api/notes', { company: cur.company, role: area.key, text, ...(officerWeek ? { round_id: officerWeek } : {}) });
      noteDraft = { key: null, text: '' };
      toast(okText, 'ok');
    } catch (ex) { toast(ex.message, 'error'); btn.disabled = false; return; }
    await refresh();
  };
  app.querySelector('[data-note-save]')?.addEventListener('click', (e) => saveNote(e.currentTarget, ta.value, ta.value.trim() ? 'ההערה נשמרה ✓' : 'ההערה נמחקה'));
  app.querySelector('[data-note-del]')?.addEventListener('click', (e) => saveNote(e.currentTarget, '', 'ההערה נמחקה'));
  app.querySelector('[data-sign-all]')?.addEventListener('click', (e) => sign(e.currentTarget, { role: area.key }, `כל השורות שלך ל${coName(cur.company)} נחתמו ✓`));
}

// ---------- company form (read-only): by area, each row its own signature ----------
const FINAL_TEXT = {
  awaiting_signatures: 'ממתינים לחתימות קציני המטה',
  awaiting_approval: 'כל קציני המטה חתמו — ממתינים לאישור מג״ד',
  approved: 'הטופס אושר על ידי המג״ד',
};
function formView(f, { openRound = false, round = null, edit = false, up = {} } = {}) {
  const officeSign = me.kind === 'office' && openRound;
  const areas = f.areas.map((a) => {
    const st = a.legacy && !a.signed_count
      ? `${yes('נחתם')} <span class="role-by">${esc(a.legacy.signer_name)} · ${esc(fmtStamp(a.legacy.signed_at))} (גרסה קודמת)</span>`
      : a.done ? yes('הושלם') : a.signed_count ? partial(a.signed_count, a.total) : no(`0/${a.total}`);
    const missing = a.items.filter((it) => !it.signed);
    const missBox = missing.length && !(a.legacy && !a.signed_count)
      ? `<div class="area-missing"><b>חסר — ${missing.length === 1 ? 'סעיף אחד' : `${missing.length} סעיפים`}:</b><ul>${missing.map((it) => `<li>${esc(it.label)}</li>`).join('')}</ul></div>`
      : '';
    const noteBox = a.note ? noteView(a.note) : '';
    const calls = a.done ? '' : callButtons(a, f, round);
    const rows = a.items.map((it) => `
      <li class="item-row ${it.signed ? 'signed' : 'unsigned'} ${rowAnim(f.company, it)}">
        <span class="item-name">${esc(it.label)}</span>
        <span class="item-st">${it.signed
          ? `${yes(it.by_admin ? 'סומן ע״י המג״ד' : 'חתם')}<span class="role-by">${esc(it.signer_name)} · ${esc(fmtStamp(it.signed_at))}</span>`
          : no('חסר')}</span>${it.signed && officeSign && a.office ? undoHere(f.company, it.key, 'row') : ''}
        ${!edit && officeSign && a.office && !it.signed ? `<button type="button" class="btn btn-sm btn-primary no-print" data-office-sign="${esc(it.key)}">חתום</button>` : ''}
        ${edit && !it.signed ? `<button type="button" class="btn btn-sm no-print" data-mark="${esc(it.key)}">סמן כחתום</button>` : ''}
        ${edit && it.by_admin && f.status !== 'approved' ? `<button type="button" class="btn btn-sm btn-ghost no-print" data-unmark="${esc(it.key)}">בטל סימון</button>` : ''}
      </li>`).join('');
    return `<details class="area ${a.done ? 'done' : ''}" data-area="${esc(a.key)}" ${openAreas.has(a.key) ? 'open' : ''}>
      <summary><span class="area-name">${esc(a.label)}${a.note ? ' <span class="note-badge" title="יש הערה">💬</span>' : ''}</span><span class="area-st">${st}</span></summary>
      ${noteBox}${missBox}${calls}<ul class="item-list">${rows}</ul></details>`;
  }).join('');
  const markFinal = f.status === 'approved' ? '<span class="mark yes" aria-hidden="true">✓</span>'
    : '<span class="mark wait" aria-hidden="true">…</span>';
  return `
    <div class="print-head">
      <img src="/icons/logo.png" alt="">
      <div><b>טופס טיולים — ${esc(coName(f.company))}</b>
        <span>${round ? `${esc(weekName(round))}${round.starts_on ? ` · ${esc(weekDates(round))}` : ''}` : ''}</span>
        <span>הודפס: ${esc(fmtStamp(new Date().toISOString()))}</span></div>
    </div>
    <div class="form-head"><h1>${esc(coName(f.company))}</h1>
      <button type="button" class="btn btn-sm no-print" data-pdf data-company="${esc(f.company)}" data-name="${esc(`טופס טיולים - ${coName(f.company)}${round ? ` - ${weekName(round)}` : ''}`)}">⬇ הורדת PDF</button>
      <span class="count">${f.areas_done}/${f.areas_total} תחומים · ${f.signed_count}/${f.total} שורות</span></div>
    ${notesSummary(f)}
    ${uploadsView(f.uploads, up)}
    <p class="small muted" style="margin-top:.8rem">לחיצה על תחום מציגה אילו סעיפים חסרים בו, ומי חתם על השאר ומתי.</p>
    <div class="areas">${areas}</div>
    <div class="final ${f.status}" role="status">${markFinal}<div>אישור מג״ד: ${FINAL_TEXT[f.status]}
      ${f.approval ? `<small>אושר על ידי ${esc(f.approval.approver_name)} · ${esc(fmtStamp(f.approval.approved_at))}</small>` : ''}</div></div>`;
}

/** A staff officer's note to the company. */
function noteView(n) {
  return `<div class="note-box" role="note"><b>💬 הערה מ${esc(n.author_name)}:</b> ${esc(n.text)}<small>${esc(fmtStamp(n.updated_at))}</small></div>`;
}
/** One-tap call to the officers of an area (their phone from their account). */
function callButtons(a, f, round) {
  if (!a.contacts?.length) return '<p class="small muted call-none no-print">אין קצין רשום לתחום הזה</p>';
  const missing = a.items.filter((it) => !it.signed).map((it) => `• ${it.label}`).join('\n');
  const wa = (c) => {
    const text = `היי ${c.name}, בטופס הטיולים של ${coName(f.company)}${round ? ` (${weekName(round)})` : ''} חסר אצלך בתחום ${a.label}:\n${missing}\n${location.origin}`;
    return `https://wa.me/972${String(c.phone).replace(/\D/g, '').replace(/^0/, '')}?text=${encodeURIComponent(text)}`;
  };
  return `<div class="calls no-print">${a.contacts.map((c) => `<div class="contact"><span class="contact-name">${esc(c.name)}</span>
    <a class="btn btn-sm call-btn" href="tel:${esc(c.phone)}" aria-label="התקשרות ל${esc(c.name)}">${PHONE_ICON} התקשרות</a>
    <a class="btn btn-sm call-btn" href="${esc(wa(c))}" target="_blank" rel="noopener" aria-label="וואטסאפ ל${esc(c.name)}">${WA_ICON} וואטסאפ</a></div>`).join('')}</div>`;
}
const PHONE_ICON = '<svg class="c-ic" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" d="M5 3.5h3l1.5 4-2 1.3a11 11 0 0 0 5.7 5.7l1.3-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 3 5.5a2 2 0 0 1 2-2Z"/></svg>';
const WA_ICON = '<svg class="c-ic wa" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.4-.2Z"/></svg>';
/** All the notes of a form at the top, so the company sees at once what is still expected of it. */
function notesSummary(f) {
  const list = f.areas.filter((a) => a.note);
  if (!list.length) return '';
  return `<div class="notes-sum"><b>💬 הערות מקציני המטה (${list.length})</b><ul>${list.map((a) => `<li><b>${esc(a.label)}:</b> ${esc(a.note.text)}</li>`).join('')}</ul></div>`;
}

/** "הורדת PDF": draws the form on A4 pages and downloads the file (see /js/pdf.js). */
async function downloadPdf(btn) {
  if (btn.disabled) return;
  const src = tab.startsWith('edit-') && editData ? editData : tab === 'view' && viewData ? viewData : state;
  const form = src?.form?.company === btn.dataset.company ? src.form : src?.forms?.find((x) => x.company === btn.dataset.company);
  if (!form) return;
  btn.disabled = true;
  const overlay = document.createElement('div');
  overlay.className = 'pdf-overlay';
  overlay.setAttribute('role', 'status');
  overlay.innerHTML = '<div><span class="pdf-spin" aria-hidden="true"></span><b>מכין את קובץ ה־PDF…</b></div>';
  document.body.append(overlay);
  try {
    const { downloadFormPdf } = await import('./pdf.js');
    await downloadFormPdf({ form, round: src.round, title: coName(form.company), filename: btn.dataset.name || 'טופס טיולים' });
    toast('קובץ ה־PDF הורד ✓', 'ok');
  } catch (ex) {
    toast(ex.message || 'יצירת ה־PDF נכשלה. נסו שוב', 'error');
  } finally {
    overlay.remove();
    if (btn.isConnected) btn.disabled = false;
  }
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-pdf]'); if (b) downloadPdf(b); });

function renderCompany() {
  const { round, form } = state;
  const open = round?.status === 'open';
  shell(`${roundBar(round)}<section class="panel">${round ? formView(form, { openRound: open, round, up: { canUpload: open, canDelete: open } }) : `<div class="form-head"><h1>${esc(coName(me.company_key))}</h1></div><p class="muted">הטופס של השבוע נטען…</p>`}</section>`);
  if (round) wireUploads(app, { company: form.company, reload: refresh });
  wireAreas();
}

// ---------- מג״ד ----------
const coStatus = (f) => f.status === 'approved' ? yes('אושר')
  : f.status === 'awaiting_approval' ? '<span class="mark wait" aria-hidden="true">!</span><span class="st-wait">לאישורך</span>'
  : `<span class="mark no" aria-hidden="true"></span><span class="st-no">${f.areas_done}/${f.areas_total}</span>`;

function renderAdmin() {
  const { round, forms } = state;
  const open = round?.status === 'open';
  if (!selected || !forms.some((f) => f.company === selected)) {
    selected = (forms.find((f) => f.status === 'awaiting_approval') || forms[0]).company;
  }
  const f = forms.find((x) => x.company === selected);
  const list = forms.map((x) => `
    <button class="co" data-co="${esc(x.company)}" aria-current="${x.company === selected}">
      <span class="co-name">${esc(coName(x.company))}</span><span class="co-st">${coStatus(x)}</span>
    </button>`).join('');
  const approve = round ? approveBox(f) : '';
  shell(`
    ${roundBar(round)}
    ${round ? `<div class="split">
      <nav class="co-list" aria-label="פלוגות"><h2>פלוגות · ${forms.filter((x) => x.status === 'approved').length}/${forms.length} אושרו</h2>${list}</nav>
      <section class="panel">${formView(f, { openRound: open, round, up: { canDelete: true } })}${approve}</section>
    </div>` : ''}`);
  app.querySelectorAll('[data-co]').forEach((b) => b.addEventListener('click', () => {
    selected = b.dataset.co; openAreas = new Set(); renderAdmin();
    if (matchMedia('(max-width: 760px)').matches) app.querySelector('.panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  wireApprove(f, null, refresh);
  wireUploads(app, { company: f.company, reload: refresh });
  wireAreas();
  app.querySelectorAll('[data-office-sign]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      const r = await api.post('/api/sign', { company: f.company, item: b.dataset.officeSign });
      startUndo(f.company, r.items, r.undo_seconds || 10, null, false);
    } catch (ex) { toast(ex.message, 'error'); }
    await refresh();
  }));
  wireUndo();
}

/** Final approval, or cancelling it (any week). */
function approveBox(f) {
  if (me.kind !== 'admin') {
    const txt = f.status === 'approved' ? '✓ הטופס אושר על ידי המג״ד' : f.status === 'awaiting_approval' ? 'כל השורות נחתמו — ממתין לאישור המג״ד' : 'האישור הסופי — אצל המג״ד בלבד';
    return `<div class="approve-box"><span class="muted small">${txt}</span></div>`;
  }
  if (f.status === 'approved') {
    return `<div class="approve-box"><button type="button" class="btn btn-danger" data-unapprove>ביטול האישור</button></div>`;
  }
  const ready = f.status === 'awaiting_approval';
  return `<div class="approve-box">
    <button class="btn-sign" data-approve ${ready ? '' : 'disabled'}>אישור סופי לטופס</button>
    <span class="muted small">${ready ? 'כל השורות נחתמו' : `${f.total - f.signed_count === 1 ? 'חסרה שורה אחת' : `חסרות ${f.total - f.signed_count} שורות`} — האישור ייפתח כשכל השורות ייחתמו`}</span>
  </div>`;
}
function wireApprove(f, roundId, reload) {
  const extra = roundId ? { round_id: roundId } : {};
  app.querySelector('[data-approve]')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { await api.post('/api/approve', { company: f.company, ...extra }); toast(`הטופס של ${coName(f.company)} אושר ✓`, 'ok'); }
    catch (ex) { toast(ex.message, 'error'); }
    await reload();
  });
  app.querySelector('[data-unapprove]')?.addEventListener('click', async () => {
    if (!(await confirmSheet({ title: 'ביטול האישור', text: `לבטל את האישור הסופי של ${coName(f.company)}? אפשר לאשר שוב אחר כך.`, confirmLabel: 'ביטול האישור' }))) return;
    try { await api.post('/api/approve/cancel', { company: f.company, ...extra }); toast('האישור בוטל', 'ok'); }
    catch (ex) { toast(ex.message, 'error'); }
    await reload();
  });
}

// ---------- staff officer: companies given to him for viewing (read only) ----------
let viewWeek = null;   // the week shown (null = this week)
let viewData = null;
async function renderView() {
  let rounds, data;
  try {
    rounds = (await api.get('/api/rounds')).rounds;
    const id = viewWeek && rounds.some((r) => r.id === viewWeek) ? viewWeek : (rounds.find((r) => r.status === 'open') || rounds[0])?.id;
    data = id ? await api.get(`/api/rounds/${id}`) : null;
  } catch (ex) { toast(ex.message, 'error'); return; }
  if (tab !== 'view') return;
  viewData = data;
  if (!data || !data.forms.length) { shell('<section class="panel"><p class="muted">אין פלוגות לצפייה.</p></section>'); return; }
  const { round, forms } = data;
  if (!selected || !forms.some((x) => x.company === selected)) selected = forms[0].company;
  const f = forms.find((x) => x.company === selected);
  const list = forms.map((x) => `
    <button class="co" data-co="${esc(x.company)}" aria-current="${x.company === selected}">
      <span class="co-name">${esc(coName(x.company))}</span><span class="co-st">${coStatus(x)}</span>
    </button>`).join('');
  const weeks = rounds.map((r) => `<option value="${r.id}" ${r.id === round.id ? 'selected' : ''}>${esc(weekName(r))}${r.status === 'open' ? ' · השבוע' : ''}${r.starts_on ? ` · ${esc(weekDates(r))}` : ''}</option>`).join('');
  shell(`
    <div class="round-bar">
      <div class="rb-text"><b>פלוגות באחריותי</b> <span class="muted small">צפייה בלבד — את החתימות שלך עושים בלשונית החתימות</span></div>
      <label class="small">שבוע: <select id="view-week">${weeks}</select></label>
    </div>
    <div class="split">
      <nav class="co-list" aria-label="פלוגות"><h2>פלוגות · ${esc(weekName(round))}</h2>${list}</nav>
      <section class="panel">${formView(f, { round, up: {} })}</section>
    </div>`);
  wireAreas();
  app.querySelector('#view-week').addEventListener('change', (e) => { const id = Number(e.target.value); viewWeek = rounds.find((r) => r.id === id)?.status === 'open' ? null : id; openAreas = new Set(); renderView(); });
  app.querySelectorAll('[data-co]').forEach((b) => b.addEventListener('click', () => { selected = b.dataset.co; openAreas = new Set(); renderView(); }));
}

// ---------- מג״ד: editing a past week (history → עריכה) ----------
async function renderEdit(id) {
  let data;
  try { data = await api.get(`/api/rounds/${id}`); } catch (ex) { toast(ex.message, 'error'); location.hash = '#/history'; return; }
  if (tab !== `edit-${id}`) return;
  editData = data;
  const { round, forms } = data;
  if (!selected || !forms.some((x) => x.company === selected)) selected = forms[0].company;
  const f = forms.find((x) => x.company === selected);
  const list = forms.map((x) => `
    <button class="co" data-co="${esc(x.company)}" aria-current="${x.company === selected}">
      <span class="co-name">${esc(coName(x.company))}</span><span class="co-st">${coStatus(x)}</span>
    </button>`).join('');
  const current = round.status === 'open';
  const state_ = current ? '<span class="tag">השבוע הנוכחי</span>' : round.reopened ? '<span class="tag pend">פתוח לחתימה מאוחרת</span>' : '<span class="tag">🔒 נעול לקציני המטה</span>';
  const reopenBtn = current ? '' : round.reopened
    ? '<button type="button" class="btn btn-big" data-lock>🔒 נעילה</button>'
    : '<button type="button" class="btn btn-primary btn-big" data-reopen>פתיחה לקציני המטה</button>';
  shell(`
    <div class="round-bar edit-bar">
      <div class="rb-text"><b>עריכת ${esc(weekName(round))}</b> ${state_} <span class="muted">${esc(weekDates(round))}</span>
        <div class="muted small">סמנו שורות חסרות בשמכם, אשרו או בטלו אישור${current ? '' : ', או פתחו את השבוע כדי שקציני המטה יחתמו בו באיחור'}. חתימות של קציני מטה אי אפשר למחוק.</div></div>
      ${reopenBtn}
      <a class="btn" href="#/history">חזרה להיסטוריה</a>
    </div>
    <div class="split">
      <nav class="co-list" aria-label="פלוגות"><h2>פלוגות · ${forms.filter((x) => x.status === 'approved').length}/${forms.length} אושרו</h2>${list}</nav>
      <section class="panel">${formView(f, { round, edit: true, up: { canUpload: true, canDelete: true } })}${approveBox(f)}</section>
    </div>`);
  const reload = () => renderEdit(id);
  wireAreas();
  app.querySelectorAll('[data-co]').forEach((b) => b.addEventListener('click', () => { selected = b.dataset.co; openAreas = new Set(); reload(); }));
  app.querySelectorAll('[data-mark]').forEach((b) => b.addEventListener('click', () => busyCall(b, () => api.post(`/api/rounds/${id}/mark`, { company: f.company, item: b.dataset.mark }), 'סומן כחתום', reload)));
  app.querySelectorAll('[data-unmark]').forEach((b) => b.addEventListener('click', () => busyCall(b, () => api.post(`/api/rounds/${id}/unmark`, { company: f.company, item: b.dataset.unmark }), 'הסימון בוטל', reload)));
  app.querySelector('[data-reopen]')?.addEventListener('click', async () => {
    if (!(await confirmSheet({ title: `פתיחת ${weekName(round)} לחתימה`, text: 'קציני המטה יוכלו לבחור את השבוע הזה ולחתום בו באיחור, עד שתנעלו אותו שוב.', confirmLabel: 'פתיחה' }))) return;
    busyCall(null, () => api.post(`/api/rounds/${id}/reopen`, { open: true }), 'השבוע נפתח לקציני המטה', reload);
  });
  app.querySelector('[data-lock]')?.addEventListener('click', () => busyCall(null, () => api.post(`/api/rounds/${id}/reopen`, { open: false }), 'השבוע ננעל', reload));
  wireApprove(f, id, reload);
  wireUploads(app, { company: f.company, roundId: id, reload });
}
async function busyCall(btn, fn, okText, reload) {
  if (btn) btn.disabled = true;
  try { await fn(); toast(okText, 'ok'); } catch (ex) { toast(ex.message, 'error'); }
  await reload();
}


// ---------- undo a signature (10 seconds) ----------
// No floating bar: "ביטול" with a shrinking ring shows right where the officer tapped — in the signed row, or in
// place of the big "sign all" button — so it never covers anything. Survives the live re-renders.
let recent = null;         // { company, items, roundId, all, start, seconds }
let fresh = new Set();     // rows that were just signed: their fill animates once
let undone = new Set();    // rows whose signature was just taken back: they fade back in
let undoTick = null;
const undoLeft = () => (recent ? Math.max(0, recent.seconds - (Date.now() - recent.start) / 1000) : 0);
function startUndo(company, items, seconds, roundId, all) {
  if (!items?.length) return;
  recent = { company, items, roundId, all, start: Date.now(), seconds };
  fresh = new Set(items.map((k) => `${company}|${k}`));
  clearInterval(undoTick);
  undoTick = setInterval(() => {
    const left = undoLeft();
    document.querySelectorAll('.undo-ring b').forEach((b) => { b.textContent = Math.ceil(left); });
    if (left <= 0) endUndo();
  }, 250);
}
function endUndo() {
  clearInterval(undoTick);
  recent = null;
  const els = document.querySelectorAll('.undo-inline, .sign-undo');
  if (!els.length) return;
  els.forEach((el) => el.classList.add('out'));
  setTimeout(render, 320);
}
/** CSS class for the row's one-time animation. */
function rowAnim(company, it) {
  const id = `${company}|${it.key}`;
  if (it.signed && fresh.has(id)) { fresh.delete(id); return 'fresh'; }
  if (!it.signed && undone.has(id)) { undone.delete(id); return 'back'; }
  return '';
}
function undoButton() {
  const left = undoLeft();
  const spent = recent.seconds - left;
  return `<button type="button" class="undo-inline" data-undo aria-label="ביטול החתימה (${Math.ceil(left)} שניות)">ביטול
    <span class="undo-ring" style="--undo-total:${recent.seconds}s;--undo-spent:-${spent.toFixed(2)}s"><svg viewBox="0 0 32 32" aria-hidden="true"><circle class="bg" cx="16" cy="16" r="14"/><circle class="fg" cx="16" cy="16" r="14"/></svg><b>${Math.ceil(left)}</b></span></button>`;
}
/** The undo button for one signed row (only for a row signed on its own, a few seconds ago). */
function undoHere(company, key, _kind) {
  if (!recent || recent.all || recent.company !== company || !recent.items.includes(key) || undoLeft() <= 0) return '';
  return undoButton();
}
function wireUndo() {
  app.querySelectorAll('[data-undo]').forEach((b) => b.addEventListener('click', async () => {
    if (!recent) return;
    b.disabled = true;
    const { company, items, roundId } = recent;
    try {
      const r = await api.post('/api/sign/undo', { company, items, ...(roundId ? { round_id: roundId } : {}) });
      toast(r.removed === 1 ? 'החתימה בוטלה' : `${r.removed} חתימות בוטלו`, 'ok');
      undone = new Set(items.map((k) => `${company}|${k}`));
    } catch (ex) { toast(ex.message, 'error'); }
    clearInterval(undoTick); recent = null;
    await refresh();
  }));
}

