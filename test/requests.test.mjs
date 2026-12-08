import assert from "node:assert/strict";
import {
  validateRequest, buildCard, corsHeaders, shortError, formatDate, ValidationError, MAX_TITLE,
} from "../supabase/functions/_shared/request-logic.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const bad = (input, re) => assert.throws(() => validateRequest(input), (e) => e instanceof ValidationError && re.test(e.message));

t("valid request is trimmed and defaulted", () => {
  assert.deepEqual(validateRequest({ title: "  דוח חדש ", description: " פרטים " }), {
    title: "דוח חדש", description: "פרטים", priority: "normal", due_date: null, assignee_trello_id: null,
  });
});

t("missing / too long title rejected", () => {
  bad({ title: "   " }, /כותרת/);
  bad({ title: "x".repeat(MAX_TITLE + 1) }, /ארוכה/);
  bad(null, /לא תקינה/);
});

t("priority, date and assignee validated", () => {
  bad({ title: "a", priority: "now" }, /דחיפות/);
  bad({ title: "a", due_date: "2026-02-30" }, /תאריך/);
  bad({ title: "a", due_date: "31/12/2026" }, /תאריך/);
  bad({ title: "a", assignee_trello_id: "abc" }, /מבצע/);
  const ok = validateRequest({ title: "a", priority: "urgent", due_date: "2026-12-31", assignee_trello_id: "5f1a2b3c4d5e6f7a8b9c0d1e" });
  assert.equal(ok.due_date, "2026-12-31");
  assert.equal(ok.assignee_trello_id, "5f1a2b3c4d5e6f7a8b9c0d1e");
});

t("prototype keys are not accepted as priority", () => {
  bad({ title: "a", priority: "toString" }, /דחיפות/);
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

console.log(`\n${n} tests passed`);
