// מיון וסינון של לוג הדרישות. לוגיקה טהורה בלי DOM, נבדקת ב-Node (test/log-view.test.mjs)
import { CATEGORIES, WORK_STATUSES } from "./supabase/functions/_shared/request-logic.js";

export const NONE = "__none"; // ערך סינון: "ללא" (דרישה בלי תחום / בלי מבצע/ת)

// סדר העמודות בטבלה. first = כיוון הלחיצה הראשונה
export const SORT_KEYS = [
  { key: "created_at", first: "desc" },
  { key: "title", first: "asc" },
  { key: "category", first: "asc" },
  { key: "requester_name", first: "asc" },
  { key: "priority", first: "asc" },
  { key: "due_date", first: "asc" },
  { key: "assignee_name", first: "asc" },
  { key: "work_status", first: "asc" },
  { key: "status", first: "asc" },
  { key: "last_update_at", first: "desc" },
];

const PRIORITY_ORDER = ["urgent", "high", "normal", "low"]; // מהדחוף לנמוך
const SEND_ORDER = ["failed", "pending", "sent"]; // בעיות קודם

const index = (list, v) => {
  const i = list.indexOf(v);
  return i < 0 ? null : i;
};

/** ערך להשוואה בעמודה, או null כשאין ערך (ריק תמיד בסוף). */
export function sortValue(key, r) {
  switch (key) {
    case "priority": return index(PRIORITY_ORDER, r.priority);
    case "category": return index(Object.keys(CATEGORIES), r.category);
    case "work_status": return index(Object.keys(WORK_STATUSES), r.work_status);
    case "status": return index(SEND_ORDER, r.status);
    case "created_at":
    case "last_update_at":
    case "due_date": return r[key] ? Date.parse(r[key]) : null;
    default: return r[key] ? String(r[key]).trim() : null;
  }
}

function compare(a, b) {
  return typeof a === "string" ? a.localeCompare(b, "he") : a - b;
}

/** ממיין עותק של השורות. בלי מיון נשאר סדר השרת (החדשות קודם). ריקים תמיד בסוף. */
export function sortRows(rows, sort) {
  if (!sort?.key) return rows;
  const dir = sort.dir === "desc" ? -1 : 1;
  return [...rows].sort((x, y) => {
    const a = sortValue(sort.key, x);
    const b = sortValue(sort.key, y);
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return dir * compare(a, b);
  });
}

/** לחיצה על כותרת: כיוון ראשון, אחר כך ההפוך, ואז חזרה לסדר המקורי. */
export function nextSort(current, key) {
  const first = SORT_KEYS.find((c) => c.key === key)?.first ?? "asc";
  const second = first === "asc" ? "desc" : "asc";
  if (current?.key !== key) return { key, dir: first };
  if (current.dir === first) return { key, dir: second };
  return null;
}

export const EMPTY_FILTERS = { category: "", priority: "", work_status: "", assignee: "", requester: "", send: "" };

export function hasFilters(f) {
  return Object.values(f).some(Boolean);
}

/** מסנן שורות לפי הבחירות. כמה סינונים פועלים יחד (וגם). */
export function filterRows(rows, f) {
  return rows.filter((r) => {
    if (f.category && (f.category === NONE ? r.category : r.category !== f.category)) return false;
    if (f.priority && r.priority !== f.priority) return false;
    if (f.work_status && r.work_status !== f.work_status) return false;
    if (f.assignee && (f.assignee === NONE ? r.assignee_name : r.assignee_name !== f.assignee)) return false;
    if (f.requester && r.requester_name !== f.requester) return false;
    if (f.send && r.status !== f.send) return false;
    return true;
  });
}

/** ערכים שונים בעמודה, בסדר אלפביתי (לרשימות הסינון). */
export function distinct(rows, key) {
  return [...new Set(rows.map((r) => r[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "he"));
}
