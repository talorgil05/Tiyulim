// "עריכת הטופס" (לשכה / מג״ד): add, remove, reword and reorder the rows of each area, from this week or
// from next week. Weeks that already passed keep their rows; a rewording shows everywhere (it is a fix).
import { api } from './api.js';
import { esc, fmtStamp, toast, openSheet, confirmSheet, busy } from './util.js';

let areaKey = null;   // the area being edited (kept across live refreshes)

const IC = {
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10l6 6 6-6"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="M13.5 6.5l4 4"/></svg>',
  del: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>',
};

/** How many companies already finished this area this week (they would show "חסר" again). */
function finishedCount(state, key) {
  return (state?.forms || []).filter((f) => f.areas.some((a) => a.key === key && a.done)).length;
}

const whenPicker = (name, nextWeek, warn) => `
  <fieldset class="fe-when"><legend>מתי זה מתחיל?</legend>
    <label><input type="radio" name="${name}" value="next" checked><span><b>מהשבוע הבא</b><small>שבוע ${nextWeek.week} — השבוע הזה נשאר כמו שהוא</small></span></label>
    <label><input type="radio" name="${name}" value="now"><span><b>מהשבוע הזה</b><small>${warn}</small></span></label>
  </fieldset>`;

export async function renderFormEdit(ctx) {
  let data, state;
  try { [data, state] = await Promise.all([api.get('/api/form-rows'), api.get('/api/state').catch(() => null)]); }
  catch (ex) { toast(ex.message, 'error'); return; }
  ctx.setState(state);   // the top bar shows this week
  if (!data.areas.some((a) => a.key === areaKey)) areaKey = data.areas[0].key;
  const area = data.areas.find((a) => a.key === areaKey);
  const done = finishedCount(state, area.key);
  const reload = () => renderFormEdit(ctx);

  const rows = area.rows.map((r, i) => `
    <li class="fe-row ${r.starts_next ? 'is-next' : ''} ${r.ends_now ? 'is-ending' : ''}" data-key="${esc(r.key)}">
      <span class="fe-n">${i + 1}</span>
      <span class="fe-label">${esc(r.label)}
        ${r.starts_next ? '<span class="fe-tag next">מתחיל מהשבוע הבא</span>' : ''}
        ${r.ends_now ? '<span class="fe-tag end">יורד מהשבוע הבא</span>' : ''}</span>
      <span class="fe-act">
        ${r.ends_now ? '<button type="button" class="btn btn-sm" data-restore>החזרה</button>' : `
        <button type="button" class="fe-ic" data-move="up" aria-label="למעלה" ${i === 0 ? 'disabled' : ''}>${IC.up}</button>
        <button type="button" class="fe-ic" data-move="down" aria-label="למטה" ${i === area.rows.length - 1 ? 'disabled' : ''}>${IC.down}</button>
        <button type="button" class="fe-ic" data-rename aria-label="תיקון ניסוח">${IC.edit}</button>
        <button type="button" class="fe-ic danger" data-remove aria-label="הורדת השורה">${IC.del}</button>`}
      </span>
    </li>`).join('');
  const log = data.changes.filter((c) => c.area_key === area.key);

  ctx.shell(`
    <div class="users-head"><h1>עריכת הטופס</h1><span class="muted">השבוע: שבוע ${data.week.week}</span></div>
    <p class="small muted" style="margin-top:-.4rem">כאן משנים את השורות שקציני המטה חותמים עליהן. שבועות שכבר עברו נשארים כמו שהיו.</p>
    <div class="field fe-area"><label for="fe-area">תחום</label>
      <select id="fe-area">${data.areas.map((a) => `<option value="${esc(a.key)}" ${a.key === area.key ? 'selected' : ''}>${esc(a.label)}${a.only ? ` (${a.only.length} פלוגות)` : ''}</option>`).join('')}</select></div>
    <section class="panel fe-panel">
      <div class="fe-head"><h2>${esc(area.label)}</h2><span class="muted small">${area.rows.length} שורות</span></div>
      ${area.rows.length ? `<ol class="fe-rows">${rows}</ol>` : '<p class="muted">אין שורות בתחום הזה.</p>'}
      <button type="button" class="btn btn-primary fe-add" data-add>＋ הוספת שורה</button>
    </section>
    ${log.length ? `<details class="fe-log"><summary>שינויים אחרונים ב${esc(area.label)} (${log.length})</summary>
      <ul>${log.map((c) => `<li><span>${esc(c.text)}</span><small>${esc(c.user_name)} · ${esc(fmtStamp(c.at))}</small></li>`).join('')}</ul></details>` : ''}`);

  const app = document.getElementById('app');
  app.querySelector('#fe-area').addEventListener('change', (e) => { areaKey = e.target.value; reload(); });
  const warnNow = (verb) => (done ? `<b class="fe-warn">${done === 1 ? 'פלוגה אחת שכבר סיימה' : `${done} פלוגות שכבר סיימו`} את ${esc(area.label)} ${verb}</b>` : 'משנה גם את הטופס של השבוע הנוכחי');

  // add a row
  app.querySelector('[data-add]').addEventListener('click', () => {
    const s = openSheet({
      title: `שורה חדשה ב${area.label}`,
      body: `<form id="fe-form" novalidate><div class="form-error" hidden></div>
        <div class="field"><label for="fe-text">מה צריך לעשות?</label>
          <input id="fe-text" type="text" maxlength="120" placeholder="למשל: עמידה בתוכנית ש.כ מפקדים" required></div>
        ${whenPicker('when', data.next_week, warnNow('יחזרו ל"חסר"'))}</form>`,
      foot: '<button type="button" class="btn" data-close>ביטול</button><button type="submit" form="fe-form" class="btn btn-primary">הוספה</button>',
    });
    s.$('#fe-text').focus();
    s.$('#fe-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const err = s.$('.form-error');
      const label = s.$('#fe-text').value.trim();
      if (label.length < 2) { err.textContent = 'יש לכתוב את השורה'; err.hidden = false; return; }
      busy(s.$('[type=submit]'), async () => {
        try {
          await api.post('/api/form-rows', { area: area.key, label, when: s.$('input[name=when]:checked').value });
          s.close(); toast('השורה נוספה ✓', 'ok'); reload();
        } catch (ex) { err.textContent = ex.message; err.hidden = false; }
      });
    });
  });

  app.querySelectorAll('.fe-row').forEach((li) => {
    const row = area.rows.find((r) => r.key === li.dataset.key);
    const post = (url, body, ok) => api.post(`/api/form-rows/${encodeURIComponent(row.key)}${url}`, body).then(() => { toast(ok, 'ok'); reload(); }, (ex) => toast(ex.message, 'error'));
    li.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => busy(b, () => post('/move', { dir: b.dataset.move }, 'הסדר עודכן'))));
    li.querySelector('[data-restore]')?.addEventListener('click', (e) => busy(e.currentTarget, () => post('/restore', {}, 'השורה תישאר ✓')));
    li.querySelector('[data-rename]')?.addEventListener('click', () => {
      const s = openSheet({
        title: 'תיקון ניסוח',
        body: `<form id="fe-form" novalidate><div class="form-error" hidden></div>
          <div class="field"><label for="fe-text">הטקסט של השורה</label>
            <input id="fe-text" type="text" maxlength="120" value="${esc(row.label)}" required></div>
          <p class="small muted">התיקון יופיע בכל השבועות, גם בקודמים, והחתימות על השורה נשארות. אם השורה משתנה במהות — עדיף להוריד אותה ולהוסיף חדשה.</p></form>`,
        foot: '<button type="button" class="btn" data-close>ביטול</button><button type="submit" form="fe-form" class="btn btn-primary">שמירה</button>',
      });
      const input = s.$('#fe-text'); input.focus(); input.select();
      s.$('#fe-form').addEventListener('submit', (e) => {
        e.preventDefault();
        busy(s.$('[type=submit]'), async () => {
          try { await api.post(`/api/form-rows/${encodeURIComponent(row.key)}/rename`, { label: input.value }); s.close(); toast('הניסוח עודכן ✓', 'ok'); reload(); }
          catch (ex) { const err = s.$('.form-error'); err.textContent = ex.message; err.hidden = false; }
        });
      });
    });
    li.querySelector('[data-remove]')?.addEventListener('click', async () => {
      if (row.starts_next) {   // not shown yet: just take the addition back
        if (await confirmSheet({ title: 'ביטול ההוספה', text: `השורה "${row.label}" עוד לא התחילה. לבטל אותה?`, confirmLabel: 'ביטול ההוספה' })) post('/remove', { when: 'next' }, 'ההוספה בוטלה');
        return;
      }
      const s = openSheet({
        title: 'הורדת שורה',
        body: `<form id="fe-form" novalidate><p>להוריד את <b>"${esc(row.label)}"</b> מ${esc(area.label)}?</p>
          ${whenPicker('when', data.next_week, 'השורה תיעלם גם מהשבוע הזה')}
          <p class="small muted">בשבועות שכבר עברו השורה והחתימות עליה נשארות.</p></form>`,
        foot: '<button type="button" class="btn" data-close>ביטול</button><button type="submit" form="fe-form" class="btn btn-danger">הורדה</button>',
      });
      s.$('#fe-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const when = s.$('input[name=when]:checked').value;
        busy(s.$('[type=submit]'), async () => { s.close(); await post('/remove', { when }, 'השורה הורדה'); });
      });
    });
  });
}
