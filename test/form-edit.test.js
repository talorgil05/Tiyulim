// The לשכה / מג״ד edit the form's rows in the app; a password reset gives 8 digits that must be replaced.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';

const SETUP = 'setup-code-123456';
let server, db, base, dir;
let now = new Date('2026-12-16T10:00:00Z');   // Wednesday of week 51
const nextWeek = () => { now = new Date(now.getTime() + 7 * 864e5); };

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiyulim-fe-'));
  ({ server, db } = await createApp({ dbUrl: path.join(dir, 't.db'), setupCode: SETUP, clock: () => now, log: { error() {} } }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); db.close(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });

function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { cookie, 'Content-Type': 'application/json', 'X-Requested-With': 'tiyulim' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { get: (u) => call('GET', u), post: (u, b) => call('POST', u, b), patch: (u, b) => call('PATCH', u, b) };
}
const admin = client(), office = client(), officer = client();
let phoneN = 0;
const phone = () => `05${String(20000000 + phoneN++).padStart(8, '0')}`;
const idOf = async (name) => (await admin.get('/api/users')).data.users.find((u) => u.full_name === name).id;
const rowsOf = async (c, key, round) => {
  const st = round ? (await c.get(`/api/rounds/${round}`)).data : (await c.get('/api/state')).data;
  return st.forms.find((f) => f.company === 'א').areas.find((a) => a.key === key).items;
};

test('setup: מג״ד, לשכה and a לוחמה officer', async () => {
  await admin.post('/api/auth/register', { full_name: 'מג״ד', phone: phone(), password: 'password1', setup_code: SETUP });
  await office.post('/api/auth/register', { full_name: 'לשכה', phone: phone(), password: 'password1', request_kind: 'office' });
  await officer.post('/api/auth/register', { full_name: 'קצין לוחמה', phone: phone(), password: 'password1', request_kind: 'officer', role_keys: ['lochama'] });
  assert.equal((await admin.patch(`/api/users/${await idOf('לשכה')}`, { kind: 'office' })).status, 200);
  assert.equal((await admin.patch(`/api/users/${await idOf('קצין לוחמה')}`, { kind: 'officer', role_keys: ['lochama'] })).status, 200);
});

test('only מג״ד / לשכה edit the form', async () => {
  assert.equal((await officer.get('/api/form-rows')).status, 403);
  assert.equal((await officer.post('/api/form-rows', { area: 'lochama', label: 'שורה', when: 'next' })).status, 403);
  const fr = (await office.get('/api/form-rows')).data;
  assert.equal(fr.week.week, 51);
  // (the row planned in code from week 1/2027 is listed too, as "starts next week" — it is in the future)
  assert.deepEqual(fr.areas.find((a) => a.key === 'lochama').rows.map((r) => [r.label, r.starts_next]),
    [['הזנת מעקבים', false], ['זיכוי עזרי אימון', false], ['עמידה בתוכנית ש.כ מפקדים', true]]);
});

let roundA;
test('a row added "from next week" leaves this week alone; then the officer signs it', async () => {
  const st = (await admin.get('/api/state')).data;
  roundA = st.round.id;
  assert.equal((await officer.post('/api/sign', { company: 'א' })).status, 200);   // all his rows this week
  assert.equal((await office.post('/api/form-rows', { area: 'lochama', label: '  שורת   בדיקה חדשה ', when: 'next' })).status, 200);
  assert.equal((await rowsOf(admin, 'lochama')).length, 2);                        // this week: unchanged, still done
  const fr = (await office.get('/api/form-rows')).data;
  const added = fr.areas.find((a) => a.key === 'lochama').rows.at(-1);
  assert.equal(added.label, 'שורת בדיקה חדשה');
  assert.equal(added.starts_next, true);
  assert.match(fr.changes[0].text, /נוספה השורה "שורת בדיקה חדשה" מהשבוע הבא/);
  assert.equal(fr.changes[0].user_name, 'לשכה');
  nextWeek();
  const rows = await rowsOf(admin, 'lochama');
  assert.deepEqual(rows.map((r) => r.label), ['הזנת מעקבים', 'זיכוי עזרי אימון', 'שורת בדיקה חדשה']);
  assert.equal((await officer.post('/api/sign', { company: 'א', item: rows[2].key })).status, 200);
  assert.equal((await rowsOf(admin, 'lochama', roundA)).length, 2);                // the past week keeps its two rows
});

test('a row added "from this week" shows at once and is needed for the approval', async () => {
  assert.equal((await admin.post('/api/form-rows', { area: 'lag', label: 'שורה חדשה לבדיקה', when: 'now' })).status, 200);
  const rows = await rowsOf(admin, 'lag');
  assert.ok(rows.some((r) => r.label === 'שורה חדשה לבדיקה' && !r.signed));
});

test('remove from this week / from next week; a past week keeps the row and its signature', async () => {
  const key = (await rowsOf(admin, 'lochama'))[0].key;   // signed in week 51
  assert.equal((await office.post(`/api/form-rows/${key}/remove`, { when: 'next' })).status, 200);
  assert.ok((await rowsOf(admin, 'lochama')).some((r) => r.key === key));          // still here this week
  let fr = (await office.get('/api/form-rows')).data;
  assert.equal(fr.areas.find((a) => a.key === 'lochama').rows.find((r) => r.key === key).ends_now, true);
  // changed my mind: it stays
  assert.equal((await office.post(`/api/form-rows/${key}/restore`)).status, 200);
  fr = (await office.get('/api/form-rows')).data;
  assert.equal(fr.areas.find((a) => a.key === 'lochama').rows.find((r) => r.key === key).ends_now, false);
  // now remove it from this week
  assert.equal((await office.post(`/api/form-rows/${key}/remove`, { when: 'now' })).status, 200);
  assert.ok(!(await rowsOf(admin, 'lochama')).some((r) => r.key === key));
  assert.ok(!(await office.get('/api/form-rows')).data.areas.find((a) => a.key === 'lochama').rows.some((r) => r.key === key));
  const past = await rowsOf(admin, 'lochama', roundA);
  assert.ok(past.find((r) => r.key === key).signed);                               // week 51 as it was
  assert.equal((await office.post(`/api/form-rows/${key}/remove`, { when: 'now' })).data.code, 'removed');
  // an addition that has not started yet is simply taken back
  await office.post('/api/form-rows', { area: 'tash', label: 'שורה שתבוטל', when: 'next' });
  const t = (await office.get('/api/form-rows')).data.areas.find((a) => a.key === 'tash').rows.find((r) => r.label === 'שורה שתבוטל');
  assert.equal((await office.post(`/api/form-rows/${t.key}/remove`, { when: 'next' })).status, 200);
  assert.ok(!(await office.get('/api/form-rows')).data.areas.find((a) => a.key === 'tash').rows.some((r) => r.key === t.key));
});

test('rewording shows in every week; reordering', async () => {
  const key = (await rowsOf(admin, 'lochama', roundA))[1].key;   // זיכוי עזרי אימון
  assert.equal((await office.post(`/api/form-rows/${key}/rename`, { label: 'זיכוי עזרי אימון ומטרות' })).status, 200);
  assert.equal((await rowsOf(admin, 'lochama', roundA)).find((r) => r.key === key).label, 'זיכוי עזרי אימון ומטרות');
  assert.equal((await office.post(`/api/form-rows/${key}/rename`, { label: 'x' })).status, 400);
  const list = async () => (await office.get('/api/form-rows')).data.areas.find((a) => a.key === 'lochama').rows.map((r) => r.key);
  const before = await list();
  assert.equal((await office.post(`/api/form-rows/${before.at(-1)}/move`, { dir: 'up' })).status, 200);
  assert.deepEqual(await list(), [...before.slice(0, -2), before.at(-1), before.at(-2)]);
  assert.equal((await office.post(`/api/form-rows/${before[0]}/move`, { dir: 'down' })).status, 200);
  assert.equal((await list())[1], before[0]);
});

test('password reset: 8 digits, and he must choose his own before anything else', async () => {
  const id = await idOf('קצין לוחמה');
  const { password } = (await office.post(`/api/users/${id}/reset-password`)).data;
  assert.match(password, /^\d{8}$/);
  assert.equal((await admin.get('/api/users')).data.users.find((u) => u.id === id).must_change_password, true);
  const c = client();
  const login = await c.post('/api/auth/login', { full_name: 'קצין לוחמה', password });
  assert.equal(login.data.user.must_change_password, true);
  assert.equal((await c.get('/api/state')).data.code, 'must_change_password');
  assert.equal((await c.post('/api/sign', { company: 'א' })).data.code, 'must_change_password');
  assert.equal((await c.get('/api/auth/me')).status, 200);
  assert.equal((await c.post('/api/auth/set-password', { new_password: password })).data.code, 'same_password');
  assert.equal((await c.post('/api/auth/set-password', { new_password: 'short' })).status, 400);
  const done = await c.post('/api/auth/set-password', { new_password: 'my-own-pass' });
  assert.equal(done.status, 200);
  assert.equal(done.data.user.must_change_password, false);
  assert.equal((await c.get('/api/state')).status, 200);
  assert.equal((await c.post('/api/auth/set-password', { new_password: 'another-pass' })).data.code, 'not_needed');
  assert.equal((await client().post('/api/auth/login', { full_name: 'קצין לוחמה', password: 'my-own-pass' })).status, 200);
});
