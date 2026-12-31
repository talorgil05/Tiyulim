// Full flow from the spec, over real HTTP against a temporary database file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { ROLES, COMPANIES, rolesFor } from '../server/constants.js';

const SETUP = 'setup-code-123456';
let server, db, base, dir;
let now = new Date('2026-11-17T10:00:00Z');
const at = (iso) => { now = new Date(iso); };
const later = (sec) => { now = new Date(now.getTime() + sec * 1000); };

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiyulim-'));
  ({ server, db } = await createApp({ dbUrl: path.join(dir, 't.db'), setupCode: SETUP, clock: () => now, log: { error() {} } }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close(); db.close();
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows may still hold the file */ }
});

/** A tiny client that keeps its own session cookie. */
function client() {
  let cookie = '';
  const call = async (method, url, body, { csrf = true } = {}) => {
    const headers = { cookie };
    if (method !== 'GET') { headers['Content-Type'] = 'application/json'; if (csrf) headers['X-Requested-With'] = 'tiyulim'; }
    const res = await fetch(base + url, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { get: (u) => call('GET', u), post: (u, b, o) => call('POST', u, b, o), patch: (u, b) => call('PATCH', u, b), raw: (u) => fetch(base + u, { headers: { cookie } }) };
}

const admin = client();
const officers = {};   // role key → client
const companies = {};  // company → client

const PW = 'password1';
const AS_CO = { request_kind: 'company', company_key: 'א' };
let phoneN = 0;
const nextPhone = () => `05${String(10000000 + phoneN++).padStart(8, '0')}`;
const users = async () => (await admin.get('/api/users')).data.users;
const idOf = async (name) => (await users()).find((u) => u.full_name === name).id;

test('registration: full name + phone; validation; the new account is pending', async () => {
  const c = client();
  assert.equal((await c.post('/api/auth/register', { full_name: 'א', phone: nextPhone(), password: PW, ...AS_CO })).status, 400);          // name too short
  assert.equal((await c.post('/api/auth/register', { full_name: 'דני לוי', phone: '123', password: PW, ...AS_CO })).status, 400);          // phone
  assert.equal((await c.post('/api/auth/register', { full_name: 'דני לוי', phone: nextPhone(), password: 'short', ...AS_CO })).status, 400); // password
  const ok = await c.post('/api/auth/register', { full_name: '  דני   לוי ', phone: '050-123 4567', password: PW, ...AS_CO });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.full_name, 'דני לוי');
  assert.equal(ok.data.user.phone, '0501234567');
  assert.equal(ok.data.user.kind, 'pending');
  assert.deepEqual(ok.data.user.request, { kind: 'company', company_key: 'א', label: 'פלוגה א' });
  // "who are you" is required, and must be valid
  assert.equal((await client().post('/api/auth/register', { full_name: 'בלי בחירה', phone: nextPhone(), password: PW })).data.code, 'request');
  assert.equal((await client().post('/api/auth/register', { full_name: 'בלי תחום', phone: nextPhone(), password: PW, request_kind: 'officer', role_keys: [] })).data.code, 'request');
  assert.equal((await client().post('/api/auth/register', { full_name: 'תחום שגוי', phone: nextPhone(), password: PW, request_kind: 'officer', role_keys: ['nope'] })).status, 400);
  assert.equal((await client().post('/api/auth/register', { full_name: 'פלוגה שגויה', phone: nextPhone(), password: PW, request_kind: 'company', company_key: 'ז' })).status, 400);
  const two = await client().post('/api/auth/register', { full_name: 'שני תחומים', phone: nextPhone(), password: PW, request_kind: 'officer', role_keys: ['tikshuv', 'hadracha', 'tikshuv'] });
  assert.deepEqual(two.data.user.request.role_keys, ['hadracha', 'tikshuv']);
  assert.equal(two.data.user.request.label, 'הדרכה + תקשוב');
  // a kind sent in the request is ignored
  const sneaky = await client().post('/api/auth/register', { full_name: 'מנסה להיות מגד', phone: nextPhone(), password: PW, kind: 'admin', request_kind: 'admin' });
  assert.equal(sneaky.data.code, 'request');   // מג״ד can't be requested
  const sneaky2 = await client().post('/api/auth/register', { full_name: 'מנסה להיות מגד', phone: nextPhone(), password: PW, kind: 'admin', ...AS_CO });
  assert.equal(sneaky2.data.user.kind, 'pending');
  // the name is the login name, so it is unique (case/space-insensitive)
  assert.equal((await client().post('/api/auth/register', { full_name: 'דני לוי', phone: nextPhone(), password: PW, ...AS_CO })).data.code, 'name_taken');
  // pending: no forms, no signing
  assert.deepEqual((await c.get('/api/state')).data, { pending: true });
  assert.equal((await c.post('/api/sign', { company: 'א' })).status, 403);
  assert.equal((await c.get('/api/users')).status, 403);
});

test('first מג״ד: register with the one-time setup code', async () => {
  const bad = await admin.post('/api/auth/register', { full_name: 'סא״ל ישראל', phone: nextPhone(), password: PW, setup_code: 'wrong-code-xxxx' });
  assert.equal(bad.status, 403);
  const ok = await admin.post('/api/auth/register', { full_name: 'סא״ל ישראל', phone: nextPhone(), password: PW, setup_code: SETUP });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.kind, 'admin');
  const again = await client().post('/api/auth/register', { full_name: 'עוד מגד', phone: nextPhone(), password: PW, setup_code: SETUP });
  assert.equal(again.data.code, 'setup_closed');
  // login is by full name
  assert.equal((await client().post('/api/auth/login', { full_name: 'סא״ל ישראל', password: PW })).status, 200);
  assert.equal((await client().post('/api/auth/login', { full_name: 'סא״ל ישראל', password: 'wrong-pass' })).status, 401);
});

test('everyone registers; the מג״ד assigns each a role or company; others cannot', async () => {
  for (const r of ROLES) {
    officers[r.key] = client();
    // the לשכה's row is signed by a לשכה account (kind 'office'), not by an officer
    const ask = r.office ? AS_CO : { request_kind: 'officer', role_keys: [r.key] };
    assert.equal((await officers[r.key].post('/api/auth/register', { full_name: `קצין ${r.label}`, phone: nextPhone(), password: PW, ...ask })).status, 200);
  }
  for (const c of COMPANIES) {
    companies[c] = client();
    assert.equal((await companies[c].post('/api/auth/register', { full_name: `רס״פ ${c}`, phone: nextPhone(), password: PW, request_kind: 'company', company_key: c })).status, 200);
  }
  const list = await users();
  assert.equal(list[0].kind, 'pending');   // pending first
  const asked = list.find((u) => u.full_name === 'קצין רכב');
  assert.deepEqual(asked.request.role_keys, ['rechev']);
  assert.equal(list.find((u) => u.full_name === 'רס״פ 601').request.company_key, '601');
  for (const r of ROLES) {
    const res = await admin.patch(`/api/users/${list.find((u) => u.full_name === `קצין ${r.label}`).id}`, r.office ? { kind: 'office' } : { kind: 'officer', role_key: r.key });
    assert.equal(res.status, 200, res.data?.error);
    if (!r.office) assert.equal(res.data.user.role_key, r.key);
  }
  for (const c of COMPANIES) {
    assert.equal((await admin.patch(`/api/users/${list.find((u) => u.full_name === `רס״פ ${c}`).id}`, { kind: 'company', company_key: c })).status, 200);
  }
  // bad values
  const someone = list.find((u) => u.full_name === 'דני לוי').id;
  assert.equal((await admin.patch(`/api/users/${someone}`, { kind: 'officer' })).status, 400);
  assert.equal((await admin.patch(`/api/users/${someone}`, { kind: 'company', company_key: 'לא קיימת' })).status, 400);
  // nobody else can change permissions
  assert.equal((await officers.rechev.patch(`/api/users/${someone}`, { kind: 'admin' })).status, 403);
  assert.equal((await companies['א'].get('/api/users')).status, 403);
  assert.equal((await users()).find((u) => u.full_name === 'קצין רכב').request, null);   // approved: no request left
  // the officer's own session now sees the officer screen
  assert.ok(Array.isArray((await officers.rechev.get('/api/state')).data.companies));
});

test('תקשוב assigns every permission except מג״ד', async () => {
  const k = officers.tikshuv;
  assert.equal((await k.get('/api/auth/me')).data.user.can_manage_users, true);
  assert.equal((await officers.rechev.get('/api/auth/me')).data.user.can_manage_users, false);
  assert.equal((await k.get('/api/users')).status, 200);
  const newbie = client();
  await newbie.post('/api/auth/register', { full_name: 'חייל חדש', phone: nextPhone(), password: PW, ...AS_CO });
  const id = await idOf('חייל חדש');
  // allowed: officer, company, back to pending
  assert.equal((await k.patch(`/api/users/${id}`, { kind: 'company', company_key: 'ב' })).status, 200);
  assert.equal((await k.patch(`/api/users/${id}`, { kind: 'officer', role_key: 'chinuch' })).status, 200);
  assert.equal((await newbie.get('/api/auth/me')).data.user.role_key, 'chinuch');
  assert.equal((await k.patch(`/api/users/${id}`, { kind: 'pending' })).status, 200);
  // not allowed: granting מג״ד, touching a מג״ד, changing himself, on/off
  const magad = await idOf('סא״ל ישראל');
  assert.equal((await k.patch(`/api/users/${id}`, { kind: 'admin' })).data.code, 'admin_only');
  assert.equal((await k.patch(`/api/users/${magad}`, { kind: 'pending' })).data.code, 'admin_only');
  assert.equal((await k.patch(`/api/users/${await idOf('קצין תקשוב')}`, { kind: 'officer', role_key: 'rechev' })).data.code, 'self');
  assert.equal((await k.patch(`/api/users/${id}`, { active: false })).status, 403);
  // a מג״ד's password and account are off limits
  assert.equal((await k.post(`/api/users/${magad}/reset-password`)).data.code, 'admin_only');
  assert.equal((await k.post(`/api/users/${magad}/delete`, { confirm_name: 'סא״ל ישראל' })).data.code, 'admin_only');
  assert.equal((await k.post(`/api/users/${await idOf('קצין תקשוב')}/delete`, { confirm_name: 'קצין תקשוב' })).data.code, 'self');
  // allowed: password reset and delete of anyone else
  const { password } = (await k.post(`/api/users/${id}/reset-password`)).data;
  assert.equal((await newbie.get('/api/auth/me')).status, 401);
  assert.equal((await client().post('/api/auth/login', { full_name: 'חייל חדש', password })).status, 200);
  assert.equal((await k.post(`/api/users/${id}/delete`, { confirm_name: 'חייל חדש' })).status, 200);
  assert.equal((await users()).some((u) => u.id === id), false);
  // and nothing else of the מג״ד's
  assert.equal((await k.post('/api/approve', { company: 'א' })).status, 403);
  assert.equal((await k.get('/api/rounds')).status, 403);
});

test('the מג״ד can give מג״ד to anyone; the last מג״ד is protected', async () => {
  const me = await idOf('סא״ל ישראל');
  // only one מג״ד: can't lose the role, be deactivated or be deleted
  assert.equal((await admin.patch(`/api/users/${me}`, { kind: 'pending' })).data.code, 'last_admin');
  const dani = client();
  await dani.post('/api/auth/login', { full_name: 'דני לוי', password: PW });
  const daniId = await idOf('דני לוי');
  assert.equal((await admin.patch(`/api/users/${daniId}`, { kind: 'admin' })).status, 200);
  assert.equal((await dani.get('/api/users')).status, 200);   // דני is now a מג״ד
  // דני may now remove the first מג״ד's role, but not his own when he is the last
  assert.equal((await dani.patch(`/api/users/${me}`, { kind: 'pending' })).status, 200);
  assert.equal((await dani.patch(`/api/users/${daniId}`, { kind: 'pending' })).data.code, 'last_admin');
  assert.equal((await dani.patch(`/api/users/${me}`, { kind: 'admin' })).status, 200);   // and back
  // demote דני again
  assert.equal((await admin.patch(`/api/users/${daniId}`, { kind: 'pending' })).status, 200);
  assert.equal((await dani.get('/api/users')).status, 403);
});

test('the form of the current calendar week opens by itself', async () => {
  const st = (await admin.get('/api/state')).data;
  assert.equal(st.round.status, 'open');
  assert.equal(st.round.week, 47);
  assert.equal(st.round.year, 2026);
  assert.equal(st.round.starts_on, '2026-11-16');   // Monday
  assert.equal(st.round.ends_on, '2026-11-22');     // Sunday
  // nobody opens or closes forms by hand any more
  assert.equal((await admin.post('/api/rounds/open')).status, 404);
  assert.equal((await admin.post('/api/rounds/close')).status, 404);
});

test('CSRF header is required on writes', async () => {
  assert.equal((await admin.post('/api/approve', { company: 'א' }, { csrf: false })).status, 403);
});

test('officer signs row by row, or all his rows at once — only in the name of his own area', async () => {
  const rechev = ROLES.find((r) => r.key === 'rechev');
  // one row
  assert.equal((await officers.rechev.post('/api/sign', { company: 'א', item: rechev.items[0].key })).status, 200);
  const again = await officers.rechev.post('/api/sign', { company: 'א', item: rechev.items[0].key });
  assert.equal(again.status, 409);
  assert.equal(again.data.code, 'already_signed');
  let a = (await officers.rechev.get('/api/state')).data.companies.find((c) => c.company === 'א');
  assert.equal(a.signed_count, 1);
  assert.equal(a.total, rechev.items.length);
  assert.equal(a.done, false);
  assert.equal(a.items[0].signer_name, 'קצין רכב');
  assert.ok(a.items[0].signed_at);
  // another area's row, or another role: refused
  assert.equal((await officers.rechev.post('/api/sign', { company: 'א', item: 'lag.1' })).data.code, 'wrong_role');
  assert.equal((await officers.rechev.post('/api/sign', { company: 'א', role: 'lag' })).status, 403);
  assert.equal((await officers.rechev.post('/api/sign', { company: 'א', item: 'nope.1' })).status, 400);
  // "sign all" signs only what is left
  const all = await officers.rechev.post('/api/sign', { company: 'א' });
  assert.equal(all.status, 200);
  assert.equal(all.data.signed, rechev.items.length - 1);
  assert.equal((await officers.rechev.post('/api/sign', { company: 'א' })).data.code, 'already_signed');
  a = (await officers.rechev.get('/api/state')).data.companies.find((c) => c.company === 'א');
  assert.equal(a.done, true);
  // company users and the מג״ד cannot sign at all
  assert.equal((await companies['א'].post('/api/sign', { company: 'א' })).status, 403);
  assert.equal((await admin.post('/api/sign', { company: 'א' })).status, 403);
  assert.equal((await officers.rechev.post('/api/sign', { company: 'לא קיימת' })).status, 400);
  const st = (await officers.rechev.get('/api/state')).data;
  assert.equal(st.companies.find((c) => c.company === 'ב').signed_count, 0);
  assert.equal(st.forms, undefined);   // an officer never gets other areas' data
});

test('הכש״י / הכש״מ areas sign only for their own companies', async () => {
  assert.equal((await officers.kambatz_hachsham.post('/api/sign', { company: 'א' })).data.code, 'not_relevant');
  assert.equal((await officers.kambatz_hachshi.post('/api/sign', { company: '601' })).data.code, 'not_relevant');
  assert.equal((await officers.kambatz_hachshi.post('/api/sign', { company: 'מפקדה' })).data.code, 'not_relevant');
  const view = (await officers.kambatz_hachshi.get('/api/state')).data.companies;
  assert.equal(view.find((c) => c.company === 'א').applies, true);
  assert.equal(view.find((c) => c.company === 'עיט').applies, true);   // עיט goes through קמב״ץ הכש״י
  assert.equal(view.find((c) => c.company === '601').applies, false);
  assert.ok((await admin.get('/api/state')).data.forms.find((f) => f.company === 'עיט').areas.some((x) => x.key === 'kambatz_hachshi'));
  const keysOf = async (co) => (await admin.get('/api/state')).data.forms.find((f) => f.company === co).areas.map((x) => x.key);
  assert.ok((await keysOf('א')).includes('kambatz_hachshi') && !(await keysOf('א')).includes('kambatz_hachsham'));
  assert.ok((await keysOf('601')).includes('kambatz_hachsham') && !(await keysOf('601')).includes('kambatz_hachshi'));
  assert.ok(!(await keysOf('מפקדה')).includes('kambatz_hachshi') && !(await keysOf('מפקדה')).includes('kambatz_hachsham'));
});

test('one person can hold several areas; each signs only in its own name', async () => {
  const multi = client();
  await multi.post('/api/auth/register', { full_name: 'רב תפקידים', phone: nextPhone(), password: PW, ...AS_CO });
  const id = await idOf('רב תפקידים');
  assert.equal((await admin.patch(`/api/users/${id}`, { kind: 'officer', role_keys: [] })).status, 400);
  const res = await admin.patch(`/api/users/${id}`, { kind: 'officer', role_keys: ['hadracha', 'tikshuv'] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.user.role_keys, ['hadracha', 'tikshuv']);   // display order
  assert.equal(res.data.user.role_label, 'הדרכה + תקשוב');
  assert.equal(res.data.user.can_manage_users, true);                  // תקשוב is one of them
  const st = (await multi.get('/api/state')).data;
  assert.deepEqual(st.areas.map((a) => a.key), ['hadracha', 'tikshuv']);
  // "sign all" must say which area; a row says it by itself
  assert.equal((await multi.post('/api/sign', { company: 'מפקדה' })).data.code, 'role');
  assert.equal((await multi.post('/api/sign', { company: 'מפקדה', role: 'tikshuv' })).status, 200);
  assert.equal((await multi.post('/api/sign', { company: 'מפקדה', item: 'hadracha.1' })).status, 200);
  assert.equal((await multi.post('/api/sign', { company: 'מפקדה', role: 'rechev' })).data.code, 'wrong_role');
  assert.equal((await multi.post('/api/sign', { company: 'מפקדה', item: 'rechev.1' })).data.code, 'wrong_role');
  const b = (await admin.get('/api/state')).data.forms.find((f) => f.company === 'מפקדה');
  assert.equal(b.areas.find((a) => a.key === 'tikshuv').done, true);
  assert.equal(b.areas.find((a) => a.key === 'hadracha').signed_count, 1);
  assert.equal(b.areas.find((a) => a.key === 'hadracha').items[0].signer_name, 'רב תפקידים');
  // narrowing to one area
  assert.deepEqual((await admin.patch(`/api/users/${id}`, { kind: 'officer', role_keys: ['hadracha'] })).data.user.role_keys, ['hadracha']);
  assert.equal((await multi.post('/api/sign', { company: 'ג', role: 'tikshuv' })).data.code, 'wrong_role');
  assert.equal((await admin.patch(`/api/users/${id}`, { kind: 'pending' })).data.user.role_keys.length, 0);
});

test('company user sees only its own form, by area and row', async () => {
  const st = (await companies['א'].get('/api/state')).data;
  assert.equal(st.form.company, 'א');
  assert.equal(st.forms, undefined);
  assert.equal(st.form.signed_count, ROLES.find((r) => r.key === 'rechev').items.length);
  assert.equal(st.form.status, 'awaiting_signatures');
  const area = st.form.areas.find((r) => r.key === 'rechev');
  assert.equal(area.done, true);
  assert.equal(area.items[0].signer_name, 'קצין רכב');
  // another company's form shows nothing of א
  const b = (await companies['ב'].get('/api/state')).data;
  assert.equal(b.form.company, 'ב');
  assert.equal(b.form.signed_count, 0);
  // history (all companies) is the מג״ד's only
  assert.equal((await companies['א'].get('/api/rounds')).status, 403);
  assert.equal((await companies['א'].get('/api/rounds/1')).status, 403);
  assert.equal((await companies['א'].post('/api/approve', { company: 'א' })).status, 403);
});

test('final approval is blocked while one row is missing', async () => {
  const areasA = rolesFor('א');
  for (const r of areasA) if (r.key !== 'rechev' && r.key !== 'samgad') assert.equal((await officers[r.key].post('/api/sign', { company: 'א' })).status, 200, r.key);
  const samgad = ROLES.find((r) => r.key === 'samgad');
  for (const it of samgad.items.slice(0, -1)) assert.equal((await officers.samgad.post('/api/sign', { company: 'א', item: it.key })).status, 200);
  const f = (await admin.get('/api/state')).data.forms.find((x) => x.company === 'א');
  assert.equal(f.signed_count, f.total - 1);
  const r = await admin.post('/api/approve', { company: 'א' });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'missing_signatures');
});

test('all rows signed → waiting for the מג״ד (no automatic approval) → מג״ד approves', async () => {
  const samgad = ROLES.find((r) => r.key === 'samgad');
  assert.equal((await officers.samgad.post('/api/sign', { company: 'א', item: samgad.items.at(-1).key })).status, 200);
  let form = (await companies['א'].get('/api/state')).data.form;
  assert.equal(form.signed_count, form.total);
  assert.equal(form.areas_done, form.areas_total);
  assert.equal(form.status, 'awaiting_approval');
  assert.equal(form.approval, null);

  assert.equal((await officers.rechev.post('/api/approve', { company: 'א' })).status, 403);
  assert.equal((await admin.post('/api/approve', { company: 'א' })).status, 200);
  assert.equal((await admin.post('/api/approve', { company: 'א' })).status, 409);

  form = (await companies['א'].get('/api/state')).data.form;
  assert.equal(form.status, 'approved');
  assert.equal(form.approval.approver_name, 'סא״ל ישראל');
  assert.ok(form.approval.approved_at);
  assert.equal((await admin.get('/api/state')).data.forms.find((f) => f.company === 'ב').status, 'awaiting_signatures');
});

test('undo: own signature, within 10 seconds, not after the מג״ד approved', async () => {
  const first = await officers.lag.post('/api/sign', { company: 'ב' });
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.items, ['lag.1']);
  assert.equal(first.data.undo_seconds, 10);
  // someone else can't undo it
  assert.equal((await officers.rechev.post('/api/sign/undo', { company: 'ב', items: ['lag.1'] })).data.code, 'undo_expired');
  later(8);
  const u = await officers.lag.post('/api/sign/undo', { company: 'ב', items: ['lag.1'] });
  assert.equal(u.status, 200);
  assert.equal(u.data.removed, 1);
  const b = (await admin.get('/api/state')).data.forms.find((x) => x.company === 'ב');
  assert.equal(b.areas.find((a) => a.key === 'lag').signed_count, 0);
  // too late
  assert.equal((await officers.lag.post('/api/sign', { company: 'ב' })).status, 200);
  later(20);
  assert.equal((await officers.lag.post('/api/sign/undo', { company: 'ב', items: ['lag.1'] })).data.code, 'undo_expired');
  // after approval: no undo (א was approved above; sign a fresh row there is impossible, so check the rule directly)
  assert.equal((await officers.rechev.post('/api/sign/undo', { company: 'א', items: ['rechev.1'] })).data.code, 'already_approved');
  assert.equal((await companies['ב'].post('/api/sign/undo', { company: 'ב', items: ['lag.1'] })).status, 403);
});

test('Monday 00:00 (Israel) starts a new clean week; last week is closed and kept', async () => {
  at('2026-11-22T21:59:00Z');   // Sunday 23:59 in Israel: still week 47
  assert.equal((await admin.get('/api/state')).data.round.week, 47);
  at('2026-11-22T22:00:00Z');   // Monday 00:00 in Israel
  const st = (await admin.get('/api/state')).data;
  assert.equal(st.round.week, 48);
  assert.equal(st.round.status, 'open');
  for (const f of st.forms) {
    assert.equal(f.signed_count, 0, f.company);
    assert.equal(f.approval, null);
  }
  assert.equal((await officers.rechev.get('/api/state')).data.companies.every((c) => c.signed_count === 0), true);
  assert.equal((await companies['א'].get('/api/state')).data.form.status, 'awaiting_signatures');
  assert.equal((await officers.rechev.post('/api/sign', { company: 'א' })).status, 200);

  const hist = (await admin.get('/api/rounds')).data.rounds;
  assert.deepEqual(hist.map((h) => [h.week, h.status, h.approved]), [[48, 'open', 0], [47, 'closed', 1]]);
  const old = (await admin.get(`/api/rounds/${hist[1].id}`)).data;
  const a = old.forms.find((x) => x.company === 'א');
  assert.equal(a.signed_count, a.total);
  assert.equal(a.approval.approver_name, 'סא״ל ישראל');
  // last week's form is locked: undo / approve go to the new week only
  assert.equal((await admin.post('/api/approve', { company: 'ב' })).data.code, 'missing_signatures');
});

test('editing a past week: the מג״ד marks missing rows, reopens it for officers, approves or cancels', async () => {
  const w47 = (await admin.get('/api/rounds')).data.rounds.find((r) => r.week === 47);
  const sheetB = async () => (await admin.get(`/api/rounds/${w47.id}`)).data.forms.find((f) => f.company === 'ב');
  // locked: officers can't sign in it
  assert.equal((await officers.rechev.post('/api/sign', { company: 'ב', round_id: w47.id })).data.code, 'week_locked');
  // only the מג״ד edits
  assert.equal((await officers.tikshuv.post(`/api/rounds/${w47.id}/mark`, { company: 'ב', item: 'rechev.1' })).status, 403);
  assert.equal((await officers.tikshuv.post(`/api/rounds/${w47.id}/reopen`, { open: true })).status, 403);
  // mark a missing row
  assert.equal((await admin.post(`/api/rounds/${w47.id}/mark`, { company: 'ב', item: 'rechev.1' })).status, 200);
  let row = (await sheetB()).areas.find((a) => a.key === 'rechev').items[0];
  assert.equal(row.signed, true);
  assert.equal(row.by_admin, true);
  assert.equal(row.signer_name, 'סא״ל ישראל');
  assert.equal((await admin.post(`/api/rounds/${w47.id}/mark`, { company: 'ב', item: 'rechev.1' })).data.code, 'already_signed');
  assert.equal((await admin.post(`/api/rounds/${w47.id}/mark`, { company: 'א', item: 'kambatz_hachsham.1' })).data.code, 'not_relevant');
  // he can take back his own mark, never an officer's signature (קל״ג signed ב in week 47)
  assert.equal((await admin.post(`/api/rounds/${w47.id}/unmark`, { company: 'ב', item: 'lag.1' })).data.code, 'officer_signature');
  assert.equal((await admin.post(`/api/rounds/${w47.id}/unmark`, { company: 'ב', item: 'rechev.1' })).status, 200);
  assert.equal((await sheetB()).areas.find((a) => a.key === 'rechev').items[0].signed, false);

  // reopen for officers: the week shows up for them and they can sign in it
  assert.equal((await admin.post(`/api/rounds/${w47.id}/reopen`, { open: true })).data.round.reopened, true);
  const weeks = (await officers.rechev.get('/api/state')).data.weeks;
  assert.deepEqual(weeks.map((w) => w.week), [48, 47]);
  assert.equal((await officers.rechev.post('/api/sign', { company: 'ב', round_id: w47.id })).status, 200);
  const view = (await officers.rechev.get(`/api/state?round=${w47.id}`)).data;
  assert.equal(view.round.week, 47);
  assert.equal(view.areas[0].companies.find((c) => c.company === 'ב').done, true);
  // and it did not touch this week's form
  assert.equal((await officers.rechev.get('/api/state')).data.round.week, 48);
  // lock again
  assert.equal((await admin.post(`/api/rounds/${w47.id}/reopen`, { open: false })).data.round.reopened, false);
  assert.equal((await officers.rechev.post('/api/sign', { company: 'ג', round_id: w47.id })).data.code, 'week_locked');
  assert.deepEqual((await officers.rechev.get('/api/state')).data.weeks.map((w) => w.week), [48]);
  // this week's form can't be "reopened"
  const w48 = (await admin.get('/api/rounds')).data.rounds.find((r) => r.week === 48);
  assert.equal((await admin.post(`/api/rounds/${w48.id}/reopen`, { open: true })).data.code, 'current_week');

  // approval in a past week: cancel and approve again (א was fully signed and approved in week 47)
  assert.equal((await admin.post('/api/approve/cancel', { company: 'א', round_id: w47.id })).status, 200);
  assert.equal((await admin.post('/api/approve/cancel', { company: 'א', round_id: w47.id })).data.code, 'not_approved');
  assert.equal((await admin.post('/api/approve', { company: 'א', round_id: w47.id })).status, 200);
  assert.equal((await admin.post('/api/approve', { company: 'ב', round_id: w47.id })).data.code, 'missing_signatures');
  // after approval his own marks are locked until the approval is cancelled
  assert.equal((await admin.post(`/api/rounds/${w47.id}/mark`, { company: 'ב', item: 'samgad.1' })).status, 200);
  assert.equal((await officers.tikshuv.post('/api/approve/cancel', { company: 'א', round_id: w47.id })).status, 403);
});

test('weekly uploads: the company uploads, the מג״ד and the matching officer see them, nobody else', async () => {
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]).toString('base64');
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
  const up = (who, body) => who.post('/api/uploads', body);
  // the company itself uploads (several files per item)
  const a1 = await up(companies['ב'], { company: 'ב', item: 'cars', file: { name: 'רכב 1.jpg', mime: 'image/jpeg', data: JPEG } });
  assert.equal(a1.status, 200, JSON.stringify(a1.data));
  assert.equal((await up(companies['ב'], { company: 'ב', item: 'cars', file: { name: 'רכב 2.jpg', mime: 'image/jpeg', data: JPEG } })).status, 200);
  const p1 = await up(companies['ב'], { company: 'ב', item: 'cars', file: { name: 'מעקב.pdf', mime: 'application/pdf', data: PDF } });
  assert.equal(p1.status, 200);
  // wrong type / fake content / another company / an officer: refused
  assert.equal((await up(companies['ב'], { company: 'ב', item: 'cars', file: { name: 'x.txt', mime: 'text/plain', data: PDF } })).data.code, 'file_type');
  assert.equal((await up(companies['ב'], { company: 'ב', item: 'cars', file: { name: 'x.jpg', mime: 'image/jpeg', data: PDF } })).data.code, 'file');
  assert.equal((await up(companies['ג'], { company: 'ב', item: 'cars', file: { name: 'x.jpg', mime: 'image/jpeg', data: JPEG } })).status, 403);
  assert.equal((await up(officers.lag, { company: 'ב', item: 'cars', file: { name: 'x.jpg', mime: 'image/jpeg', data: JPEG } })).status, 403);
  assert.equal((await up(companies['ב'], { company: 'ב', item: 'nope', file: { name: 'x.jpg', mime: 'image/jpeg', data: JPEG } })).data.code, 'item');

  // the company sees its upload item
  const mine = (await companies['ב'].get('/api/state')).data.form.uploads;
  assert.deepEqual(mine.map((u) => [u.key, u.count]), [['cars', 3]]);
  // the מג״ד sees everything
  assert.equal((await admin.get('/api/state')).data.forms.find((f) => f.company === 'ב').uploads.find((u) => u.key === 'cars').count, 3);
  // the רכב officer sees only צילומי רכבים; קל״ג sees none
  const rechevView = (await officers.rechev.get('/api/state')).data.uploads['ב'];
  assert.deepEqual(rechevView.map((u) => u.key), ['cars']);
  assert.equal((await officers.lag.get('/api/state')).data.uploads['ב'], undefined);

  // the file itself
  const fileGet = async (who, id) => { const r = await who.raw(`/api/files/${id}`); return r.status; };
  assert.equal(await fileGet(companies['ב'], a1.data.id), 200);
  assert.equal(await fileGet(admin, a1.data.id), 200);
  assert.equal(await fileGet(officers.rechev, a1.data.id), 200);
  assert.equal(await fileGet(officers.kambatz, p1.data.id), 404);   // not his
  assert.equal(await fileGet(officers.klia, p1.data.id), 404);
  assert.equal((await up(companies['ב'], { company: 'ב', item: 'fire', file: { name: 'x.jpg', mime: 'image/jpeg', data: JPEG } })).data.code, 'item');
  assert.equal(await fileGet(companies['ג'], a1.data.id), 404);

  // delete: the company (this week) or the מג״ד; not others
  assert.equal((await companies['ג'].post(`/api/uploads/${a1.data.id}/delete`)).status, 403);
  assert.equal((await companies['ב'].post(`/api/uploads/${a1.data.id}/delete`)).status, 200);
  assert.equal(await fileGet(admin, a1.data.id), 404);
  assert.equal((await companies['ב'].get('/api/state')).data.form.uploads.find((u) => u.key === 'cars').count, 2);
});

test('לשכה: everything the מג״ד has except the final approval', async () => {
  const office = client();
  await office.post('/api/auth/register', { full_name: 'לשכת המג״ד', phone: nextPhone(), password: PW, ...AS_CO });
  const officeId = await idOf('לשכת המג״ד');
  // only מג״ד / לשכה give לשכה — not תקשוב
  assert.equal((await officers.tikshuv.patch(`/api/users/${officeId}`, { kind: 'office' })).data.code, 'office_only');
  // …but someone who registered and asked for לשכה: תקשוב may approve that request
  const asked = await client().post('/api/auth/register', { full_name: 'מבקש לשכה', phone: nextPhone(), password: PW, request_kind: 'office' });
  assert.deepEqual(asked.data.user.request, { kind: 'office', label: 'לשכה' });
  const askedId = await idOf('מבקש לשכה');
  assert.equal((await officers.tikshuv.patch(`/api/users/${askedId}`, { kind: 'office' })).data.user.kind, 'office');
  // once he is לשכה, תקשוב can't change him any more
  assert.equal((await officers.tikshuv.patch(`/api/users/${askedId}`, { kind: 'pending' })).data.code, 'office_only');
  await admin.post(`/api/users/${askedId}/delete`, { confirm_name: 'מבקש לשכה' });
  const given = await admin.patch(`/api/users/${officeId}`, { kind: 'office' });
  assert.equal(given.status, 200);
  assert.equal(given.data.user.kind_label, 'לשכה');
  assert.equal(given.data.user.can_manage_users, true);

  // sees everything: all forms, all uploads, history, a past week
  const st = (await office.get('/api/state')).data;
  assert.equal(st.forms.length, COMPANIES.length);
  assert.equal(st.forms.find((f) => f.company === 'ב').uploads.length, 1);
  const hist = (await office.get('/api/rounds')).data.rounds;
  const w47 = hist.find((r) => r.week === 47);
  assert.equal((await office.get(`/api/rounds/${w47.id}`)).status, 200);
  // edits past weeks
  assert.equal((await office.post(`/api/rounds/${w47.id}/mark`, { company: 'ג', item: 'rechev.1' })).status, 200);
  assert.equal((await office.post(`/api/rounds/${w47.id}/reopen`, { open: true })).status, 200);
  assert.equal((await office.post(`/api/rounds/${w47.id}/reopen`, { open: false })).status, 200);
  // but never the final approval
  assert.equal((await office.post('/api/approve', { company: 'ב' })).status, 403);
  assert.equal((await office.post('/api/approve/cancel', { company: 'א', round_id: w47.id })).status, 403);

  // users: approves requests, turns accounts off/on, gives לשכה — never מג״ד, never touches a מג״ד
  const newbie = client();
  await newbie.post('/api/auth/register', { full_name: 'מבקש חדש', phone: nextPhone(), password: PW, request_kind: 'company', company_key: 'ד' });
  const nid = await idOf('מבקש חדש');
  assert.equal((await office.patch(`/api/users/${nid}`, { kind: 'company', company_key: 'ד' })).status, 200);
  assert.equal((await office.patch(`/api/users/${nid}`, { active: false })).status, 200);
  assert.equal((await office.patch(`/api/users/${nid}`, { active: true })).status, 200);
  assert.equal((await office.patch(`/api/users/${nid}`, { kind: 'office' })).status, 200);
  assert.equal((await office.patch(`/api/users/${nid}`, { kind: 'admin' })).data.code, 'admin_only');
  const magad = await idOf('סא״ל ישראל');
  assert.equal((await office.patch(`/api/users/${magad}`, { active: false })).data.code, 'admin_only');
  assert.equal((await office.post(`/api/users/${magad}/reset-password`)).data.code, 'admin_only');
  // תקשוב can't take over a לשכה account
  assert.equal((await officers.tikshuv.post(`/api/users/${nid}/reset-password`)).data.code, 'office_only');
  assert.equal((await officers.tikshuv.post(`/api/users/${nid}/delete`, { confirm_name: 'מבקש חדש' })).data.code, 'office_only');
});

test('profile: name and phone; password change logs out other sessions', async () => {
  const other = client();
  await other.post('/api/auth/login', { full_name: 'קצין קל״ג', password: PW });
  const lag = officers.lag;
  assert.equal((await lag.patch('/api/profile', { full_name: 'קצין קל״ג', phone: '12' })).status, 400);
  assert.equal((await lag.patch('/api/profile', { full_name: 'קצין רכב', phone: nextPhone() })).data.code, 'name_taken');
  const ok = await lag.patch('/api/profile', { full_name: 'קצין קל״ג', phone: '0549998877' });
  assert.equal(ok.data.user.phone, '0549998877');
  assert.equal((await lag.post('/api/profile/password', { current_password: 'nope-nope', new_password: 'newpass12' })).data.code, 'bad_password');
  assert.equal((await lag.post('/api/profile/password', { current_password: PW, new_password: 'newpass12' })).status, 200);
  assert.equal((await lag.get('/api/state')).status, 200);     // this session stays
  assert.equal((await other.get('/api/state')).status, 401);   // the other one is logged out
  assert.equal((await client().post('/api/auth/login', { full_name: 'קצין קל״ג', password: PW })).status, 401);
  assert.equal((await client().post('/api/auth/login', { full_name: 'קצין קל״ג', password: 'newpass12' })).status, 200);
});

test('tour is remembered on the account', async () => {
  assert.equal((await officers.klia.get('/api/auth/me')).data.user.onboarded, false);
  await officers.klia.post('/api/onboarding/done');
  assert.equal((await officers.klia.get('/api/auth/me')).data.user.onboarded, true);
});

test('deactivate, reset password, delete (history keeps the name)', async () => {
  const klia = await idOf('קצין קליעה');
  assert.equal((await admin.patch(`/api/users/${klia}`, { active: false })).status, 200);
  assert.equal((await officers.klia.get('/api/state')).status, 401);
  assert.equal((await client().post('/api/auth/login', { full_name: 'קצין קליעה', password: PW })).status, 403);
  assert.equal((await admin.patch(`/api/users/${await idOf('סא״ל ישראל')}`, { active: false })).status, 409);   // not yourself

  const { password } = (await admin.post(`/api/users/${await idOf('קצין תקשוב')}/reset-password`)).data;
  assert.equal((await officers.tikshuv.get('/api/state')).status, 401);
  assert.equal((await client().post('/api/auth/login', { full_name: 'קצין תקשוב', password })).status, 200);

  // ק. רכב signed in round 1 and round 2; delete him
  const rechev = await idOf('קצין רכב');
  assert.equal((await admin.post(`/api/users/${rechev}/delete`, { confirm_name: 'שם אחר' })).status, 400);
  assert.equal((await admin.post(`/api/users/${rechev}/delete`, { confirm_name: 'קצין רכב' })).status, 200);
  assert.equal((await officers.rechev.get('/api/state')).status, 401);
  assert.equal((await users()).some((u) => u.id === rechev), false);
  const hist = (await admin.get('/api/rounds')).data.rounds;
  const old = (await admin.get(`/api/rounds/${hist[hist.length - 1].id}`)).data;
  assert.equal(old.forms.find((f) => f.company === 'א').areas.find((r) => r.key === 'rechev').items[0].signer_name, 'קצין רכב');
  // the name is free again
  assert.equal((await client().post('/api/auth/register', { full_name: 'קצין רכב', phone: nextPhone(), password: PW, ...AS_CO })).status, 200);
});

test('notes: an officer leaves a note for one company; the company sees it and can call the officer', async () => {
  const note = (who, body) => who.post('/api/notes', body);
  assert.equal((await note(officers.lag, { company: 'ב', role: 'lag', text: '  עוד לא שלחתם דוח צ׳  ' })).status, 200);
  // the company sees it on the area, and only its own
  const areaB = async () => (await companies['ב'].get('/api/state')).data.form.areas.find((a) => a.key === 'lag');
  let lag = await areaB();
  assert.equal(lag.note.text, 'עוד לא שלחתם דוח צ׳');
  assert.equal(lag.note.author_name, 'קצין קל״ג');
  assert.equal((await companies['ג'].get('/api/state')).data.form.areas.find((a) => a.key === 'lag').note, null);
  // the officer sees his own note on that company
  assert.equal((await officers.lag.get('/api/state')).data.areas[0].companies.find((c) => c.company === 'ב').note.text, 'עוד לא שלחתם דוח צ׳');
  // call button: the officer's phone from his account; a deleted officer is not listed
  assert.equal(lag.contacts.length, 1);
  assert.equal(lag.contacts[0].name, 'קצין קל״ג');
  assert.match(lag.contacts[0].phone, /^05\d{8}$/);
  assert.equal((await companies['ב'].get('/api/state')).data.form.areas.find((a) => a.key === 'rechev').contacts.length, 0);
  // only in his own area; not companies, not too long
  assert.equal((await note(officers.mapam, { company: 'ב', role: 'lag', text: 'x' })).status, 403);
  assert.equal((await note(companies['ב'], { company: 'ב', role: 'lag', text: 'x' })).status, 403);
  assert.equal((await note(officers.lag, { company: 'ב', role: 'lag', text: 'x'.repeat(301) })).data.code, 'too_long');
  assert.equal((await note(officers.kambatz_hachsham, { company: 'ב', role: 'kambatz_hachsham', text: 'x' })).data.code, 'not_relevant');
  // edit replaces, empty deletes
  await note(officers.lag, { company: 'ב', role: 'lag', text: 'נשאר רק דוח צ׳' });
  assert.equal((await areaB()).note.text, 'נשאר רק דוח צ׳');
  await note(officers.lag, { company: 'ב', role: 'lag', text: '' });
  assert.equal((await areaB()).note, null);
  // a new week starts with no notes; last week is locked for notes
  await note(officers.lag, { company: 'ב', role: 'lag', text: 'דוח צ׳' });
  const oldRound = (await admin.get('/api/state')).data.round.id;
  at('2026-11-29T22:00:00Z');   // next Monday 00:00 in Israel
  assert.equal((await areaB()).note, null);
  assert.equal((await note(officers.lag, { company: 'ב', role: 'lag', text: 'x', round_id: oldRound })).data.code, 'week_locked');
  const old = (await admin.get(`/api/rounds/${oldRound}`)).data;
  assert.equal(old.forms.find((f) => f.company === 'ב').areas.find((a) => a.key === 'lag').note.text, 'דוח צ׳');   // kept in history
});

test('לשכה row: the לשכה signs "טבלת בו״ם"; it is not an officer role', async () => {
  const office = client();
  await office.post('/api/auth/register', { full_name: 'לשכה חותמת', phone: nextPhone(), password: PW, ...AS_CO });
  await admin.patch(`/api/users/${await idOf('לשכה חותמת')}`, { kind: 'office' });
  // not offered or accepted as an officer role
  assert.equal((await client().post('/api/auth/register', { full_name: 'רלשית קצינה', phone: nextPhone(), password: PW, request_kind: 'officer', role_keys: ['ralashit'] })).status, 400);
  // the לשכה signs it for a company, and can undo
  const r = await office.post('/api/sign', { company: 'ג', item: 'ralashit.1' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const area = (await companies['ג'].get('/api/state')).data.form.areas.find((a) => a.key === 'ralashit');
  assert.equal(area.label, 'לשכה');
  assert.ok(area.contacts.some((c) => c.name === 'לשכה חותמת'));   // the call button dials the לשכה
  assert.equal(area.items[0].signer_name, 'לשכה חותמת');
  assert.equal((await office.post('/api/sign/undo', { company: 'ג', items: ['ralashit.1'] })).status, 200);
  // the לשכה signs only its own row; officers cannot sign it
  assert.equal((await office.post('/api/sign', { company: 'ג', item: 'rechev.1' })).status, 403);
  assert.equal((await officers.lag.post('/api/sign', { company: 'ג', item: 'ralashit.1' })).status, 403);
});

test('an officer can be given companies to view (read only), e.g. the שלישה views מפקדה', async () => {
  const sh = officers.shalisha;
  const shId = await idOf('קצין שלישה');
  // nothing to view yet
  assert.equal((await sh.get('/api/rounds')).status, 403);
  // only for officers
  const coId = await idOf('רס״פ ב');
  assert.equal((await admin.patch(`/api/users/${coId}`, { view_companies: ['מפקדה'] })).data.code, 'view_companies');
  const given = await admin.patch(`/api/users/${shId}`, { view_companies: ['מפקדה', 'לא קיימת'] });
  assert.equal(given.status, 400);
  const ok = await admin.patch(`/api/users/${shId}`, { view_companies: ['מפקדה'] });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.deepEqual(ok.data.user.view_companies, ['מפקדה']);
  assert.deepEqual(ok.data.user.role_keys, ['shalisha']);   // the role is untouched
  // the officer sees the weeks and the whole form of מפקדה only
  const rounds = (await sh.get('/api/rounds')).data.rounds;
  assert.ok(rounds.length >= 2);
  for (const r of rounds) {
    const d = (await sh.get(`/api/rounds/${r.id}`)).data;
    assert.deepEqual(d.forms.map((x) => x.company), ['מפקדה']);
    assert.ok(d.forms[0].areas.length > 1);   // every area, not only his
  }
  // read only: no approving, no marking, no editing other areas
  const cur = rounds.find((r) => r.status === 'open');
  assert.equal((await sh.post('/api/approve', { company: 'מפקדה' })).status, 403);
  assert.equal((await sh.post(`/api/rounds/${cur.id}/mark`, { company: 'מפקדה', item: 'rechev.1' })).status, 403);
  assert.equal((await sh.post('/api/sign', { company: 'מפקדה', item: 'rechev.1' })).status, 403);
  // he still signs his own rows as before
  assert.equal((await sh.post('/api/sign', { company: 'מפקדה', item: 'shalisha.1' })).status, 200);
  // changing his permission away from officer clears it
  await admin.patch(`/api/users/${shId}`, { kind: 'pending' });
  await admin.patch(`/api/users/${shId}`, { kind: 'officer', role_keys: ['shalisha'] });
  assert.deepEqual((await users()).find((u) => u.id === shId).view_companies, []);
});
