// לוגיקה טהורה של דרישות — בלי רשת ובלי DOM, נבדקת ב-Node (test/requests.test.mjs)

export const PRIORITIES = {
  low: "נמוכה",
  normal: "רגילה",
  high: "גבוהה",
  urgent: "דחוף",
};
export const MAX_TITLE = 200;
export const MAX_DESCRIPTION = 5000;
export const RATE_LIMIT_PER_HOUR = 20;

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
  const dueRaw = input.due_date == null ? "" : String(input.due_date).trim();
  const assignee = input.assignee_trello_id == null ? "" : String(input.assignee_trello_id).trim();

  if (!title) throw new ValidationError("יש למלא כותרת");
  if (title.length > MAX_TITLE) throw new ValidationError(`הכותרת ארוכה מ-${MAX_TITLE} תווים`);
  if (description.length > MAX_DESCRIPTION) throw new ValidationError(`התיאור ארוך מ-${MAX_DESCRIPTION} תווים`);
  if (!Object.hasOwn(PRIORITIES, priority)) throw new ValidationError("דחיפות לא תקינה");
  if (dueRaw && !isRealDate(dueRaw)) throw new ValidationError("תאריך יעד לא תקין");
  if (assignee && !/^[0-9a-f]{24}$/i.test(assignee)) throw new ValidationError("מבצע/ת לא תקין/ה");

  return {
    title,
    description,
    priority,
    due_date: dueRaw || null,
    assignee_trello_id: assignee || null,
  };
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
