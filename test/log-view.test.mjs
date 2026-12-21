import assert from "node:assert/strict";
import { sortRows, nextSort, filterRows, hasFilters, distinct, NONE, EMPTY_FILTERS } from "../log-view.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const mk = (id, o = {}) => ({ id, created_at: `2026-12-${String(10 + id).padStart(2, "0")}T08:00:00Z`, title: `ד${id}`, category: null, requester_name: "נופר",
  priority: "normal", due_date: null, assignee_name: null, work_status: "new", status: "sent", last_update_at: null, ...o });
const ids = (rows) => rows.map((r) => r.id);

t("no sort keeps server order", () => {
  const rows = [mk(3), mk(2), mk(1)];
  assert.deepEqual(ids(sortRows(rows, null)), [3, 2, 1]);
});

t("priority sorts urgent first, then reversed", () => {
  const rows = [mk(1, { priority: "low" }), mk(2, { priority: "urgent" }), mk(3, { priority: "normal" }), mk(4, { priority: "high" })];
  assert.deepEqual(ids(sortRows(rows, { key: "priority", dir: "asc" })), [2, 4, 3, 1]);
  assert.deepEqual(ids(sortRows(rows, { key: "priority", dir: "desc" })), [1, 3, 4, 2]);
});

t("work status follows workflow order, not the alphabet", () => {
  const rows = [mk(1, { work_status: "done" }), mk(2, { work_status: "blocked" }), mk(3, { work_status: "new" }), mk(4, { work_status: "in_progress" })];
  assert.deepEqual(ids(sortRows(rows, { key: "work_status", dir: "asc" })), [3, 4, 2, 1]);
});

t("empty values always go last, in both directions", () => {
  const rows = [mk(1, { due_date: null }), mk(2, { due_date: "2026-12-20" }), mk(3, { due_date: "2026-12-10" })];
  assert.deepEqual(ids(sortRows(rows, { key: "due_date", dir: "asc" })), [3, 2, 1]);
  assert.deepEqual(ids(sortRows(rows, { key: "due_date", dir: "desc" })), [2, 3, 1]);
  const cats = [mk(1), mk(2, { category: "gantt" }), mk(3, { category: "authorities" })];
  assert.deepEqual(ids(sortRows(cats, { key: "category", dir: "asc" })), [3, 2, 1]);
});

t("text sorts in Hebrew order and does not mutate the input", () => {
  const rows = [mk(1, { title: "תוכנית" }), mk(2, { title: "אתר" }), mk(3, { title: "גאנט" })];
  const copy = [...rows];
  assert.deepEqual(ids(sortRows(rows, { key: "title", dir: "asc" })), [2, 3, 1]);
  assert.deepEqual(rows, copy);
});

t("send status puts problems first", () => {
  const rows = [mk(1, { status: "sent" }), mk(2, { status: "failed" }), mk(3, { status: "pending" })];
  assert.deepEqual(ids(sortRows(rows, { key: "status", dir: "asc" })), [2, 3, 1]);
});

t("header click cycles: first direction, opposite, off", () => {
  let s = nextSort(null, "title");
  assert.deepEqual(s, { key: "title", dir: "asc" });
  s = nextSort(s, "title"); assert.deepEqual(s, { key: "title", dir: "desc" });
  s = nextSort(s, "title"); assert.equal(s, null);
  // תאריכים: הראשון קודם
  assert.deepEqual(nextSort(null, "created_at"), { key: "created_at", dir: "desc" });
  assert.deepEqual(nextSort({ key: "created_at", dir: "desc" }, "created_at"), { key: "created_at", dir: "asc" });
  // מעבר לעמודה אחרת מתחיל מחדש
  assert.deepEqual(nextSort({ key: "title", dir: "desc" }, "priority"), { key: "priority", dir: "asc" });
});

t("filters combine with AND, and 'none' matches missing values", () => {
  const rows = [
    mk(1, { category: "gantt", priority: "high", assignee_name: "דנה" }),
    mk(2, { category: "gantt", priority: "low" }),
    mk(3, { category: null, priority: "high", assignee_name: "דנה" }),
    mk(4, { category: "systems", work_status: "done", status: "failed", requester_name: "לוטם" }),
  ];
  assert.deepEqual(ids(filterRows(rows, { ...EMPTY_FILTERS })), [1, 2, 3, 4]);
  assert.deepEqual(ids(filterRows(rows, { ...EMPTY_FILTERS, category: "gantt" })), [1, 2]);
  assert.deepEqual(ids(filterRows(rows, { ...EMPTY_FILTERS, category: "gantt", priority: "high" })), [1]);
  assert.deepEqual(ids(filterRows(rows, { ...EMPTY_FILTERS, category: NONE })), [3]);
  assert.deepEqual(ids(filterRows(rows, { ...EMPTY_FILTERS, assignee: NONE })), [2, 4]);
  assert.deepEqual(ids(filterRows(rows, { ...EMPTY_FILTERS, assignee: "דנה" })), [1, 3]);
  assert.deepEqual(ids(filterRows(rows, { ...EMPTY_FILTERS, work_status: "done" })), [4]);
  assert.deepEqual(ids(filterRows(rows, { ...EMPTY_FILTERS, send: "failed" })), [4]);
  assert.deepEqual(ids(filterRows(rows, { ...EMPTY_FILTERS, requester: "לוטם" })), [4]);
  assert.equal(hasFilters(EMPTY_FILTERS), false);
  assert.equal(hasFilters({ ...EMPTY_FILTERS, priority: "low" }), true);
});

t("distinct values are unique, non-empty and sorted", () => {
  assert.deepEqual(distinct([mk(1, { requester_name: "ספיר" }), mk(2, { requester_name: "אבי" }), mk(3, { requester_name: "ספיר" }), mk(4, { requester_name: "" })], "requester_name"), ["אבי", "ספיר"]);
});

console.log(`\n${n} tests passed`);
