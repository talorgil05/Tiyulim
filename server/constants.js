// Staff areas ("תחום אחריות"), in the order they are shown everywhere. Every row of an area is its own
// signature, per company and round. The keys are stored in the database: never change an existing key.
// `only`: the area applies only to these companies (the two קמב״ץ areas of הכש״י / הכש״מ).
export const HACHSHI = ['א', 'ב', 'ג', 'ד', 'ה', 'עיט'];
export const HACHSHAM = ['601', '603', '605', '607'];

// NOTE: these rows are only the starting point. On the first start they are copied into the database
// (table area_rows, migration v8), and from then on the לשכה / מג״ד edit them in the app ("עריכת הטופס").
// Changing a row here no longer changes the live form — change it in the app (or in area_rows).
// A row's key is its position (area.1, area.2…). A removed row stays as `null` so the rows after it keep
// their keys — and old signatures on the removed row are not shown on a new one.
// A row can also be { label, from, until }: it shows only in the weeks from / until that ISO week
// (written yyyyww, e.g. 202701 = week 1 of 2027), so a change "from next week" leaves earlier weeks as they were.
const area = (key, label, rows, only = null, office = false) => ({
  key, label, only, office,
  items: rows.map((r, i) => r && { key: `${key}.${i + 1}`, ...(typeof r === 'string' ? { label: r } : r) }).filter(Boolean),
});
/** yyyyww of a round (or of { year, week }). */
export const weekNum = (w) => (w ? (w.iso_year ?? w.year) * 100 + (w.iso_week ?? w.week) : null);
/** The rows of this area in that week (all rows with no week given). */
export const itemsIn = (role, wk) => role.items.filter((it) => wk == null || ((!it.from || wk >= it.from) && (!it.until || wk <= it.until)));

export const ROLES = [
  area('mashan_ka', 'משא״ן כ״א', ['שליחת סוגרי שבת', 'ביקורי בית חובה', 'ביקורי כלואים', 'סגירת טפסי טיולים – תנועות כ״א', 'הגשת חוזים וסיכומי ראיונות', 'הגשת תחקירי כ״א']),
  area('mashan_pakarit', 'משא״ן פק״רית', ['ביקורי בית חובה', 'ביקורי כלואים', 'סגירת טפסי טיולים – תנועות כ״א', 'הגשת חוזים וסיכומי ראיונות', 'הגשת תחקירי כ״א']),
  area('tash', 'ת״ש', ['ראיונות אנ״מ', 'ביקורי בית ואום']),
  area('shalisha', 'שלישה', [
    'ביצוע לומדת יוהל״ם בצה״ל 360',
    'ביצוע הסברת יוהל״ם פלוגתית לתקה״ד',
    'מעבר הסברת יוהל״ם למפקדים לתקה״ד',
    'ביצוע לומדת אובדנות בצה״ל 360',
    'ביצוע הסברת איתור וזיהוי סימני מצוקה פלוגתית לתקה״ד ע״י קבנ״ית',
    'מעבר הסברת אס״מ (איתור וזיהוי סימני מצוקה) למפקדים לתקה״ד ע״י קבנ״ית', 'תיאום יום דת חודשי', 'תיאום שיחת נהלים וזכויות רבנות לתקה״ד',
  ]),
  area('machane', 'מחנה', ['ניקיון מרחב אחריות', 'מסדר הופעה ולבוש חיילים', 'מסדר הופעה ולבוש מפקדים', 'תדריך מרותקי שבת', 'ביצוע מסדרי דגל', 'דוח תקלות בינוי']),
  area('rechev', 'רכב', ['מסדר שבועי רכבים', 'וידוא תכנית רכב לשבוע הבא']),
  area('haspaka', 'הספקה', [{ label: 'תיאום הובלות שבועיים קדימה', until: 202653 } /* moved to קל״ג */, 'רישום שאטלים הלוך וחזור', 'שליחת איש קשר למפקד נסיעה']),
  area('refua', 'רפואה', ['הגשת דוחות שבועיים', 'הזנת מעקבי רפואה', 'זיכוי אקטיק']),
  area('hadracha', 'הדרכה', ['זיכוי כיתות', 'העלאת דרישת כיתות לשבוע הבא', 'וידוא הזנה דוחות מטריציוניים', 'זיכוי ציוד כחול', 'הרשמת חיילים לסביבת חיילים', null /* was: הרשמת סגל לסביבת סגל */, 'ביצוע שיחת יעדים', 'ביצוע שאלונים שבועיים']),
  area('klia', 'קליעה', ['זיכוי ערכת תאורה', 'הגשת מעקבים שבועיים', 'זיכוי עזרי אימון']),
  area('chinuch', 'חינוך', ['הגשת מעקבי חינוך', 'איסוף תמונות שבועיות', 'הגשת תחקירי אירוע ערכי', 'הגעה לימי למידה / שיעורי פרטני']),
  area('lochama', 'לוחמה', ['הזנת מעקבים', 'זיכוי עזרי אימון', { label: 'עמידה בתוכנית ש.כ מפקדים', from: 202701 }]),
  area('aga', 'א״ג', ['מילוי מעקבים', 'קביעת אימוני השלמה', 'ביצוע אימוני בולטים', 'ביצוע אימוני כסופים', 'ביצוע אימוני בוחן קצין']),
  area('kamag', 'קמ״ג', ['מילוי מעקבים', 'קביעת אימוני השמה']),
  area('lag', 'קל״ג', ['וידוא תכנית מזון שבועיים קדימה', { label: 'תיאום הובלות שבועיים קדימה', from: 202701 }]),
  area('mapam', 'מפ״מ', ['וידוא מוכנות לוגי לסופ״ש', 'וידוא חלונות בלאי']),
  area('tikshuv', 'תקשוב', ['ירוק בעיניים צופן וקשר', 'תיאום ציוד קשר שבועיים קדימה']),
  area('kambatz', 'קמב״ץ', ['שצ״ל', 'שליחת אימונים חריגים', 'צירי מסע', 'שליחת שעמ מייל', 'שליחת סד״כ סוגר']),
  area('kambatz_hachshi', 'קמב״ץ הכש״י', ['וידוא פק״ש חתום', 'וידוא שטחי אש שבוע קדימה', 'זיכוי שטחי אש'], HACHSHI),
  area('kambatz_hachsham', 'קמב״ץ הכש״מ', ['וידוא טפ״ש', 'וידוא משטח רק״מ', 'וידוא פק״ש חתום', 'וידוא שטחי אש שבוע קדימה'], HACHSHAM),
  area('madrit', 'מדר״ית', ['בו״ם מג״ד', 'סיכומי הפעלות', 'שליחת שמות לקורסים', 'שליחת תמונות מהשבוע']),
  // signed by the לשכה (kind 'office'), not by a staff officer — it is not offered as an officer role
  area('ralashit', 'לשכה', ['טבלת בו״ם'], null, true),
  area('samgad', 'סמג״ד', ['הגשת דרך המלך שבוע נוכחי', 'הגשת תחקירי בטיחות', 'ירוק בעיניים צלם']),
];
export const ROLE_KEYS = ROLES.map((r) => r.key);
export const ROLE_LABEL = Object.fromEntries(ROLES.map((r) => [r.key, r.label]));
export const ITEM = Object.fromEntries(ROLES.flatMap((r) => r.items.map((it) => [it.key, { ...it, role_key: r.key }])));

// Companies, in the order they are shown everywhere (the name is also the key).
export const COMPANIES = ['א', 'ב', 'ג', 'ד', 'ה', '601', '603', '605', '607', 'עיט', 'מפקדה'];

/** The areas that sign for this company (the הכש״י / הכש״מ areas only for their own companies). */
export const rolesFor = (company) => ROLES.filter((r) => !r.only || r.only.includes(company));
export const roleApplies = (roleKey, company) => rolesFor(company).some((r) => r.key === roleKey);

// Old role keys (first version, 11 roles) → the area that replaced them. Roles with no matching area
// (חוג״דת, קה״סית) become "pending" so the מג״ד assigns them again.
export const LEGACY_ROLE_MAP = { rechev: 'rechev', lag: 'lag', kambatz: 'kambatz', chinuch: 'chinuch', klia: 'klia', aga: 'aga', ramad: 'lochama', kahadit: 'hadracha', kashrag: 'tikshuv' };

// This area may also manage users: permissions (everything except מג״ד), password reset, delete.
export const USER_MANAGER_ROLE = 'tikshuv';
/** An officer may hold several areas (u.role_keys); role_key is the first of them. */
export const OFFICE_AREAS = ROLES.filter((r) => r.office).map((r) => r.key);
export const OFFICER_ROLE_KEYS = ROLES.filter((r) => !r.office).map((r) => r.key);
export const roleKeysOf = (u) => (u?.kind === 'officer' ? (u.role_keys?.length ? u.role_keys : [u.role_key].filter(Boolean)).filter((k) => !OFFICE_AREAS.includes(k)) : []);
/** The areas this user signs in: an officer's own areas, or the לשכה's area for the לשכה. */
export const signAreasOf = (u) => (u?.kind === 'office' ? OFFICE_AREAS : roleKeysOf(u));
// לשכה (kind 'office'): everything the מג״ד has — sees all, edits past weeks, manages users — except the final approval.
export const isHQ = (u) => !!u && (u.kind === 'admin' || u.kind === 'office');
/** The whole form of a company: מג״ד / לשכה, or an officer the company was given to for viewing. */
export const canViewCompany = (u, c) => isHQ(u) || (u?.kind === 'officer' && (u.view_companies || []).includes(c));
export const canManageUsers = (u) => !!u && (isHQ(u) || roleKeysOf(u).includes(USER_MANAGER_ROLE));

export const KINDS = ['admin', 'office', 'officer', 'company', 'pending'];
export const KIND_LABEL = { admin: 'מנהל — מג״ד', office: 'לשכה', officer: 'קצין מטה', company: 'משתמש פלוגתי', pending: 'ממתין לשיוך' };

// Weekly uploads: besides the signatures, every company uploads photos / PDF files for these items each week.
// owners = the areas whose officers see them (the מג״ד sees all; the company sees its own). An area that
// applies only to some companies (קמב״ץ הכש״י / הכש״מ) sees only those companies' files.
// Earlier items (derech, safety, klia, hadracha, fire) were removed; their old files stay hidden.
// (זיכוי שטחי אש is not uploaded by the companies: the קמב״ץ handles it once for everyone.)
export const UPLOADS = [
  { key: 'cars', label: 'צילומי רכבים', owners: ['rechev'] },
];
export const UPLOAD = Object.fromEntries(UPLOADS.map((u) => [u.key, u]));
