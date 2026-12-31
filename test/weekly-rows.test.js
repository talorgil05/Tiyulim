// A row added or moved "from next week" shows only from that week on; earlier weeks keep their rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';

test('rows by week: לוחמה + קל״ג get new rows from week 1/2027; הספקה keeps its row until then', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiyulim-wk-'));
  let now = new Date('2026-12-31T10:00:00Z');
  const { server, db } = await createApp({ dbUrl: path.join(dir, 't.db'), setupCode: 'setup-code-123456', clock: () => now, log: { error() {} } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { cookie, 'Content-Type': 'application/json', 'X-Requested-With': 'tiyulim' }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return res.json();
  };
  try {
    await call('POST', '/api/auth/register', { full_name: 'מג״ד בדיקה', phone: '0501111111', password: 'password1', setup_code: 'setup-code-123456' });
    const labels = async (key) => (await call('GET', '/api/state')).forms.find((f) => f.company === 'א').areas.find((a) => a.key === key).items.map((i) => i.label);
    assert.ok(!(await labels('lochama')).includes('עמידה בתוכנית ש.כ מפקדים'));
    assert.ok((await labels('haspaka')).includes('תיאום הובלות שבועיים קדימה'));
    assert.ok(!(await labels('lag')).includes('תיאום הובלות שבועיים קדימה'));
    now = new Date('2027-01-04T10:00:00Z');
    assert.ok((await labels('lochama')).includes('עמידה בתוכנית ש.כ מפקדים'));
    assert.ok(!(await labels('haspaka')).includes('תיאום הובלות שבועיים קדימה'));
    assert.ok((await labels('lag')).includes('תיאום הובלות שבועיים קדימה'));
  } finally {
    server.close(); db.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});
