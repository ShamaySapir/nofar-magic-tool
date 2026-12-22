// לוגיקה טהורה של דרישות — בלי רשת ובלי DOM, נבדקת ב-Node (test/requests.test.mjs)

export const PRIORITIES = {
  low: "נמוכה",
  normal: "רגילה",
  high: "גבוהה",
  urgent: "דחוף",
};
// תחום הדרישה. בטרלו מסומן בלייבל בשם הערך בעברית (הלייבלים נוצרים ידנית בלוח)
export const CATEGORIES = {
  authorities: "רשויות",
  programs: "תוכניות",
  gantt: "גאנט",
  systems: "מערכות",
  communities: "קהילות",
};
export const MAX_TITLE = 200;
export const MAX_DESCRIPTION = 5000;
export const RATE_LIMIT_PER_HOUR = 20;

// קבצים וקישורים מצורפים
export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_LINKS = 3;
export const ALLOWED_EXTENSIONS = ["xlsx", "csv", "docx", "doc", "pdf", "png", "jpg", "jpeg", "gif", "webp", "heic"];
export const ALLOWED_LINK_HOSTS = ["docs.google.com", "drive.google.com"];

// סטטוס טיפול (בנפרד מסטטוס השליחה ל-Trello)
export const WORK_STATUSES = {
  new: "חדש",
  in_progress: "בטיפול",
  blocked: "חסום",
  waiting: "ממתין למענה",
  done: "הושלם",
};
export const MAX_UPDATE_MESSAGE = 2000;
export const UPDATES_PER_HOUR = 60;

export class ValidationError extends Error {}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(s) {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** מנרמל ובודק קלט מהטופס. זורק ValidationError עם הודעה בעברית. */
export function validateRequest(input) {
  if (!input || typeof input !== "object") throw new ValidationError("בקשה לא תקינה");
  const title = String(input.title ?? "").trim();
  const description = String(input.description ?? "").trim();
  const priority = String(input.priority ?? "normal");
  const category = String(input.category ?? "");
  const dueRaw = input.due_date == null ? "" : String(input.due_date).trim();
  const assignee = input.assignee_trello_id == null ? "" : String(input.assignee_trello_id).trim();

  if (!title) throw new ValidationError("יש למלא כותרת");
  if (title.length > MAX_TITLE) throw new ValidationError(`הכותרת ארוכה מ-${MAX_TITLE} תווים`);
  if (description.length > MAX_DESCRIPTION) throw new ValidationError(`התיאור ארוך מ-${MAX_DESCRIPTION} תווים`);
  if (!Object.hasOwn(PRIORITIES, priority)) throw new ValidationError("דחיפות לא תקינה");
  if (!category) throw new ValidationError("יש לבחור תחום");
  if (!Object.hasOwn(CATEGORIES, category)) throw new ValidationError("תחום לא תקין");
  if (dueRaw && !isRealDate(dueRaw)) throw new ValidationError("תאריך יעד לא תקין");
  if (assignee && !/^[0-9a-f]{24}$/i.test(assignee)) throw new ValidationError("מבצע/ת לא תקין/ה");

  return {
    title,
    description,
    priority,
    category,
    due_date: dueRaw || null,
    assignee_trello_id: assignee || null,
  };
}

/** שינוי תחום של דרישה קיימת. */
export function validateCategory(input) {
  if (!input || typeof input !== "object") throw new ValidationError("בקשה לא תקינה");
  const id = Number(input.id);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError("מזהה לא תקין");
  const category = String(input.category ?? "");
  if (!Object.hasOwn(CATEGORIES, category)) throw new ValidationError("תחום לא תקין");
  return { id, category };
}

/** בודק עדכון טיפול: לפחות סטטוס או הודעה; קישור https אופציונלי. */
export function validateUpdate(input) {
  if (!input || typeof input !== "object") throw new ValidationError("בקשה לא תקינה");
  const id = Number(input.id);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError("מזהה לא תקין");
  const status = input.status == null || input.status === "" ? null : String(input.status);
  const message = String(input.message ?? "").trim();
  const linkRaw = String(input.link ?? "").trim();
  if (status !== null && !Object.hasOwn(WORK_STATUSES, status)) throw new ValidationError("סטטוס לא תקין");
  if (message.length > MAX_UPDATE_MESSAGE) throw new ValidationError(`ההודעה ארוכה מ-${MAX_UPDATE_MESSAGE} תווים`);
  let link = null;
  if (linkRaw) {
    let u;
    try { u = new URL(linkRaw); } catch { throw new ValidationError("הקישור לא תקין"); }
    if (u.protocol !== "https:" || u.username || u.password || linkRaw.length > 500) {
      throw new ValidationError("הקישור חייב להיות כתובת https תקינה");
    }
    link = u.href;
  }
  if (status === null && !message && !link) throw new ValidationError("יש לבחור סטטוס או לכתוב הודעה");
  return { id, status, message, link };
}

/** שינוי מבצע/ת של דרישה קיימת. מזהה ריק = חשבון ברירת המחדל. */
export function validateAssign(input) {
  if (!input || typeof input !== "object") throw new ValidationError("בקשה לא תקינה");
  const id = Number(input.id);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError("מזהה לא תקין");
  const raw = input.assignee_trello_id == null ? "" : String(input.assignee_trello_id).trim();
  if (raw && !/^[0-9a-f]{24}$/i.test(raw)) throw new ValidationError("מבצע/ת לא תקין/ה");
  return { id, assignee_trello_id: raw || null };
}

/** טקסט התגובה שנשלחת לכרטיס ב-Trello. */
export function buildComment(update, authorName) {
  const parts = [`**${authorName}**${update.status ? ` · ${WORK_STATUSES[update.status]}` : ""}`];
  if (update.message) parts.push(update.message);
  if (update.link) parts.push(update.link);
  return parts.join("\n\n");
}

/** שם קובץ בטוח: בלי נתיב ובלי תווי בקרה, באורך סביר. */
export function safeFileName(name) {
  const base = String(name ?? "").split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return base.slice(-120) || "file";
}

/** בודק רשימת קבצים ({name,size}). מחזיר שמות נקיים באותו סדר או זורק ValidationError. */
export function validateFiles(files) {
  const list = Array.isArray(files) ? files : [];
  if (list.length > MAX_FILES) throw new ValidationError(`אפשר לצרף עד ${MAX_FILES} קבצים`);
  return list.map((f) => {
    const name = safeFileName(f?.name);
    const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      throw new ValidationError(`הקובץ "${name}" לא נתמך. סוגים מותרים: ${ALLOWED_EXTENSIONS.join(", ")}`);
    }
    const size = Number(f?.size);
    if (!Number.isFinite(size) || size <= 0) throw new ValidationError(`הקובץ "${name}" ריק`);
    if (size > MAX_FILE_BYTES) throw new ValidationError(`הקובץ "${name}" גדול מ-${MAX_FILE_BYTES / 1024 / 1024}MB`);
    return name;
  });
}

/** בודק קישורים (Google Sheets / Docs / Drive בלבד, https). מחזיר רשימה נקייה בלי כפילויות. */
export function validateLinks(links) {
  const list = (Array.isArray(links) ? links : []).map((l) => String(l ?? "").trim()).filter(Boolean);
  const out = [];
  for (const raw of list) {
    let u;
    try { u = new URL(raw); } catch { throw new ValidationError(`הקישור "${raw.slice(0, 60)}" לא תקין`); }
    if (u.protocol !== "https:" || u.username || u.password || !ALLOWED_LINK_HOSTS.includes(u.hostname) || raw.length > 500) {
      throw new ValidationError("אפשר לצרף רק קישורים של Google Sheets / Docs / Drive (https)");
    }
    if (!out.includes(u.href)) out.push(u.href);
  }
  if (out.length > MAX_LINKS) throw new ValidationError(`אפשר לצרף עד ${MAX_LINKS} קישורים`);
  return out;
}

/** תווית לקישור מצורף בכרטיס. */
export function linkLabel(href) {
  const u = new URL(href);
  if (u.pathname.startsWith("/spreadsheets")) return "Google Sheets";
  if (u.pathname.startsWith("/document")) return "Google Docs";
  if (u.pathname.startsWith("/presentation")) return "Google Slides";
  return "Google Drive";
}

/** בונה את שם ותיאור הכרטיס ב-Trello מתוך רשומת דרישה. */
export function buildCard(req, { toolUrl } = {}) {
  const lines = [
    `**מבקש/ת:** ${req.requester_name}`,
    `**דחיפות:** ${PRIORITIES[req.priority] ?? req.priority}`,
  ];
  if (req.due_date) lines.push(`**תאריך יעד:** ${formatDate(req.due_date)}`);
  if (req.assignee_name) lines.push(`**מבצע/ת:** ${req.assignee_name}`);
  if (req.description) lines.push("", req.description);
  lines.push("", "---", `דרישה #${req.id} נשלחה מכלי הדרישות${toolUrl ? `: ${toolUrl}` : ""}`);

  const prefix = req.priority === "urgent" ? "🔴 " : req.priority === "high" ? "🟠 " : "";
  return {
    name: `${prefix}${req.title}`,
    desc: lines.join("\n"),
    due: req.due_date ? `${req.due_date}T12:00:00.000Z` : null,
    idMembers: req.assignee_trello_id ? [req.assignee_trello_id] : [],
  };
}

export function formatDate(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** כותרות CORS — רק למקור המורשה. */
export function corsHeaders(origin, allowedOrigins) {
  const allowed = String(allowedOrigins ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const h = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (origin && allowed.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

/** הודעת שגיאה קצרה לשמירה בלוג, בלי לחשוף פרטים רגישים. */
export function shortError(status, body) {
  const text = String(body ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  return `Trello ${status}${text ? `: ${text}` : ""}`;
}
