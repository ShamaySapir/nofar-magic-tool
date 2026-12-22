import assert from "node:assert/strict";
import {
  validateAssign, validateCategory, CATEGORIES, validateUpdate, buildComment, WORK_STATUSES,
  validateFiles, validateLinks, safeFileName, linkLabel, MAX_FILE_BYTES,
  validateRequest, buildCard, corsHeaders, shortError, formatDate, ValidationError, MAX_TITLE,
} from "../supabase/functions/_shared/request-logic.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const bad = (input, re) => assert.throws(() => validateRequest(input), (e) => e instanceof ValidationError && re.test(e.message));

t("valid request is trimmed and defaulted", () => {
  assert.deepEqual(validateRequest({ title: "  דוח חדש ", description: " פרטים ", category: "programs" }), {
    title: "דוח חדש", description: "פרטים", priority: "normal", category: "programs", due_date: null, assignee_trello_id: null,
  });
});

t("missing / too long title rejected", () => {
  bad({ title: "   " }, /כותרת/);
  bad({ title: "x".repeat(MAX_TITLE + 1) }, /ארוכה/);
  bad(null, /לא תקינה/);
});

t("priority, date and assignee validated", () => {
  bad({ title: "a", category: "gantt", priority: "now" }, /דחיפות/);
  bad({ title: "a", category: "gantt", due_date: "2026-02-30" }, /תאריך/);
  bad({ title: "a", category: "gantt", due_date: "31/12/2026" }, /תאריך/);
  bad({ title: "a", category: "gantt", assignee_trello_id: "abc" }, /מבצע/);
  const ok = validateRequest({ title: "a", category: "systems", priority: "urgent", due_date: "2026-12-31", assignee_trello_id: "5f1a2b3c4d5e6f7a8b9c0d1e" });
  assert.equal(ok.due_date, "2026-12-31");
  assert.equal(ok.assignee_trello_id, "5f1a2b3c4d5e6f7a8b9c0d1e");
});

t("prototype keys are not accepted as priority", () => {
  bad({ title: "a", category: "gantt", priority: "toString" }, /דחיפות/);
});

t("card contains requester, priority, due, assignee and link", () => {
  const card = buildCard(
    { id: 7, title: "מסך חדש", description: "שורה", priority: "urgent", due_date: "2026-12-31",
      requester_name: "נופר", assignee_name: "דנה", assignee_trello_id: "5f1a2b3c4d5e6f7a8b9c0d1e" },
    { toolUrl: "https://example.org/#requests" },
  );
  assert.equal(card.name, "🔴 מסך חדש");
  assert.match(card.desc, /מבקש\/ת:\*\* נופר/);
  assert.match(card.desc, /דחיפות:\*\* דחוף/);
  assert.match(card.desc, /31\/12\/2026/);
  assert.match(card.desc, /מבצע\/ת:\*\* דנה/);
  assert.match(card.desc, /דרישה #7 .*https:\/\/example\.org/);
  assert.equal(card.due, "2026-12-31T12:00:00.000Z");
  assert.deepEqual(card.idMembers, ["5f1a2b3c4d5e6f7a8b9c0d1e"]);
});

t("card without optional fields", () => {
  const card = buildCard({ id: 1, title: "א", description: "", priority: "normal", requester_name: "רינת" });
  assert.equal(card.name, "א");
  assert.equal(card.due, null);
  assert.deepEqual(card.idMembers, []);
  assert.doesNotMatch(card.desc, /תאריך יעד|מבצע/);
});

t("CORS allows only listed origins", () => {
  const allowed = "https://shamaysapir.github.io, http://localhost:8000";
  assert.equal(corsHeaders("https://shamaysapir.github.io", allowed)["Access-Control-Allow-Origin"], "https://shamaysapir.github.io");
  assert.equal(corsHeaders("https://evil.example", allowed)["Access-Control-Allow-Origin"], undefined);
  assert.equal(corsHeaders(null, "")["Access-Control-Allow-Origin"], undefined);
});

t("helpers", () => {
  assert.equal(formatDate("2026-01-05"), "05/01/2026");
  assert.equal(shortError(401, " invalid\n token "), "Trello 401: invalid token");
  assert.equal(shortError(500, "x".repeat(500)).length, "Trello 500: ".length + 200);
});


const badWith = (fn, re) => assert.throws(fn, (e) => e instanceof ValidationError && re.test(e.message));
const MB = 1024 * 1024;

t("files: allowed types and sizes", () => {
  assert.deepEqual(validateFiles([{ name: "דוח.XLSX", size: 5 * MB }, { name: "a.png", size: 1 }]), ["דוח.XLSX", "a.png"]);
  assert.deepEqual(validateFiles([{ name: "מסמך.docx", size: 1 }, { name: "old.DOC", size: 1 }]), ["מסמך.docx", "old.DOC"]);
  badWith(() => validateFiles([{ name: "a.pptx", size: 1 }]), /לא נתמך/);
  badWith(() => validateFiles([{ name: "a.txt", size: 1 }]), /לא נתמך/);
  assert.deepEqual(validateFiles(undefined), []);
  badWith(() => validateFiles([{ name: "a.exe", size: 10 }]), /לא נתמך/);
  badWith(() => validateFiles([{ name: "noext", size: 10 }]), /לא נתמך/);
  badWith(() => validateFiles([{ name: "a.pdf", size: MAX_FILE_BYTES + 1 }]), /גדול/);
  badWith(() => validateFiles([{ name: "a.pdf", size: 0 }]), /ריק/);
  badWith(() => validateFiles(Array.from({ length: 6 }, () => ({ name: "a.csv", size: 1 }))), /עד 5/);
  assert.equal(validateFiles(Array.from({ length: 5 }, () => ({ name: "a.csv", size: 1 }))).length, 5);
});

t("files: names are sanitized", () => {
  assert.equal(safeFileName("../../etc/passwd.csv"), "passwd.csv");
  assert.equal(safeFileName("a\\b\\c.pdf"), "c.pdf");
  assert.equal(safeFileName("x\u0000y.csv"), "xy.csv");
});

t("links: only https Google links, deduped and capped", () => {
  const sheet = "https://docs.google.com/spreadsheets/d/abc/edit";
  assert.deepEqual(validateLinks([sheet, ` ${sheet} `, ""]), [sheet]);
  assert.deepEqual(validateLinks(undefined), []);
  badWith(() => validateLinks(["http://docs.google.com/spreadsheets/d/a"]), /Google/);
  badWith(() => validateLinks(["https://evil.example/spreadsheets"]), /Google/);
  badWith(() => validateLinks(["https://docs.google.com.evil.example/x"]), /Google/);
  badWith(() => validateLinks(["https://u:p@docs.google.com/x"]), /Google/);
  badWith(() => validateLinks(["not a url"]), /לא תקין/);
  badWith(() => validateLinks([1, 2, 3, 4].map((i) => `https://docs.google.com/spreadsheets/d/${i}`)), /עד 3/);
  assert.equal(linkLabel(sheet), "Google Sheets");
  assert.equal(linkLabel("https://drive.google.com/file/d/1"), "Google Drive");
});


t("update: needs a status, message or link; validates each", () => {
  assert.deepEqual(validateUpdate({ id: "5", status: "blocked", message: " חסום " }), { id: 5, status: "blocked", message: "חסום", link: null });
  assert.equal(validateUpdate({ id: 1, message: "תשובה", link: "https://example.com/a" }).link, "https://example.com/a");
  assert.equal(validateUpdate({ id: 1, status: "" , message: "x" }).status, null);
  badWith(() => validateUpdate({ id: 1 }), /סטטוס או/);
  badWith(() => validateUpdate({ id: 0, message: "x" }), /מזהה/);
  badWith(() => validateUpdate({ id: 1, status: "bogus" }), /סטטוס לא/);
  badWith(() => validateUpdate({ id: 1, message: "x".repeat(2001) }), /ארוכה/);
  badWith(() => validateUpdate({ id: 1, message: "x", link: "http://a.com" }), /https/);
  badWith(() => validateUpdate({ id: 1, message: "x", link: "javascript:alert(1)" }), /https/);
  badWith(() => validateUpdate({ id: 1, message: "x", link: "nope" }), /קישור/);
  assert.deepEqual(Object.keys(WORK_STATUSES), ["new", "in_progress", "blocked", "waiting", "done"]);
});

t("update: Trello comment text", () => {
  assert.equal(buildComment({ status: "done", message: "סיימתי", link: "https://x.io/r" }, "דנה"),
    "**דנה** · הושלם\n\nסיימתי\n\nhttps://x.io/r");
  assert.equal(buildComment({ status: null, message: "שאלה", link: null }, "דנה"), "**דנה**\n\nשאלה");
});

t("assign: validation", () => {
  assert.deepEqual(validateAssign({ id: "5", assignee_trello_id: "a".repeat(24) }), { id: 5, assignee_trello_id: "a".repeat(24) });
  assert.deepEqual(validateAssign({ id: 5, assignee_trello_id: "" }), { id: 5, assignee_trello_id: null });
  assert.deepEqual(validateAssign({ id: 5 }), { id: 5, assignee_trello_id: null });
  badWith(() => validateAssign({ id: 0, assignee_trello_id: "" }), /מזהה/);
  badWith(() => validateAssign({ id: 5, assignee_trello_id: "xyz" }), /מבצע/);
  badWith(() => validateAssign(null), /בקשה/);
});

t("category: required, from the fixed list, no prototype keys", () => {
  bad({ title: "a" }, /לבחור תחום/);
  bad({ title: "a", category: "" }, /לבחור תחום/);
  bad({ title: "a", category: "other" }, /תחום לא תקין/);
  bad({ title: "a", category: "toString" }, /תחום לא תקין/);
  assert.deepEqual(Object.values(CATEGORIES), ["רשויות", "תוכניות", "גאנט", "מערכות", "קהילות"]);
  assert.deepEqual(validateCategory({ id: "3", category: "gantt" }), { id: 3, category: "gantt" });
  assert.throws(() => validateCategory({ id: 3, category: "x" }), ValidationError);
  assert.throws(() => validateCategory({ id: 0, category: "gantt" }), ValidationError);
});

console.log(`\n${n} tests passed`);
