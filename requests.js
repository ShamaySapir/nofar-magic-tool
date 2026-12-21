// מסך דרישות: התחברות בקישור למייל, שליחת דרישה ל-Trello דרך Supabase, ולוג.
// אין כאן שום מפתח סודי — המפתחות של Trello יושבים רק ב-Edge Function.

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { SORT_KEYS, NONE, EMPTY_FILTERS, hasFilters, filterRows, sortRows, nextSort, distinct } from "./log-view.js";
import { CATEGORIES, MAX_FILES, validateFiles, validateLinks, validateAssign, validateCategory, validateUpdate, WORK_STATUSES, ValidationError } from "./supabase/functions/_shared/request-logic.js";

const $ = (s) => document.querySelector(s);
const SESSION_KEY = "nmt-session";
const FN_URL = `${SUPABASE_URL}/functions/v1/requests`;
const configured = !SUPABASE_URL.includes("YOUR-PROJECT") && !SUPABASE_ANON_KEY.startsWith("YOUR-");

// אינדקסי העמודות בטבלת הלוג
// כמה דרישות אחרונות נטענות ללוג (מקסימום של סופבייס לבקשה: 1000)
const LOG_LIMIT = 500;
const COL = { category: 2, assignee: 6 };
const PRIORITY = { low: "נמוכה", normal: "רגילה", high: "גבוהה", urgent: "דחוף" };
let canUpdate = false;
let logRows = [];

// "נראה לאחרונה" לכל דרישה, נשמר בדפדפן הזה בלבד (לכל משתמשת בנפרד)
const seenKey = () => `nmt-seen-${jwtEmail(session?.access_token ?? "")}`;
function loadSeen() {
  try { return JSON.parse(storage()?.getItem(seenKey()) ?? "{}"); } catch { return {}; }
}
function markSeen(id, at) {
  if (!at) return;
  try {
    const seen = loadSeen();
    seen[id] = at;
    storage()?.setItem(seenKey(), JSON.stringify(seen));
  } catch { /* ignore */ }
}
const hasNew = (r, seen) => !!r.last_update_at && !(seen[r.id] && Date.parse(seen[r.id]) >= Date.parse(r.last_update_at));
const STATUS = { sent: "✅ נשלח", failed: "⚠️ נכשל", pending: "⏳ בשליחה" };

// ── הודעות ────────────────────────────────────────────────────────────────
function say(kind, text) {
  const box = $("#req-status");
  if (!kind) return box.replaceChildren();
  const d = document.createElement("div");
  d.className = `msg ${kind}`;
  d.textContent = text;
  box.replaceChildren(d);
}

// ── סשן ───────────────────────────────────────────────────────────────────
function storage() {
  try { return window.localStorage; } catch { return null; }
}
function loadSession() {
  try { return JSON.parse(storage()?.getItem(SESSION_KEY) ?? "null"); } catch { return null; }
}
function saveSession(s) {
  try { s ? storage()?.setItem(SESSION_KEY, JSON.stringify(s)) : storage()?.removeItem(SESSION_KEY); } catch { /* ignore */ }
}
function toSession(p) {
  const expires_at = Number(p.expires_at) || Math.floor(Date.now() / 1000) + Number(p.expires_in || 3600);
  return { access_token: p.access_token, refresh_token: p.refresh_token, expires_at };
}
function jwtEmail(token) {
  try {
    const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    return JSON.parse(json).email ?? "";
  } catch { return ""; }
}

/** קולט את הסשן שמגיע בקישור ההתחברות (#access_token=…) ומנקה את הכתובת. */
export function consumeAuthRedirect() {
  const hash = location.hash.slice(1);
  if (!/(^|&)(access_token|error)=/.test(hash)) return false;
  const p = Object.fromEntries(new URLSearchParams(hash));
  if (p.access_token) saveSession(toSession(p));
  else pendingError = p.error_description || "ההתחברות נכשלה, נסי לשלוח קישור חדש";
  history.replaceState(null, "", `${location.pathname}${location.search}#requests`);
  return true;
}
let pendingError = "";

let session = null;
async function validSession() {
  if (!session) return null;
  if (session.expires_at - 60 > Date.now() / 1000) return session;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  }).catch(() => null);
  if (!res?.ok) { logout(false); return null; }
  session = toSession(await res.json());
  saveSession(session);
  return session;
}

async function authed(url, init = {}) {
  const s = await validSession();
  if (!s) throw new Error("ההתחברות פגה, יש להתחבר מחדש");
  const res = await fetch(url, {
    ...init,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${s.access_token}`,
      // בשליחת קבצים (FormData) הדפדפן קובע את הכותרת בעצמו
      ...(init.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => null);
  if (res.status === 401) { logout(false); throw new Error("ההתחברות פגה, יש להתחבר מחדש"); }
  if (!res.ok) throw new Error(data?.error || data?.message || "אירעה שגיאה, נסי שוב");
  return data;
}

// ── מצבי מסך ──────────────────────────────────────────────────────────────
function render() {
  $("#req-setup").hidden = configured;
  $("#req-login").hidden = !configured || !!session;
  $("#req-app").hidden = !configured || !session;
  if (session) $("#req-user").textContent = jwtEmail(session.access_token);
}

function logout(callServer = true) {
  if (callServer && session) {
    fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` },
    }).catch(() => {});
  }
  session = null;
  saveSession(null);
  membersLoaded = false;
  canUpdate = false;
  render();
}

// ── התחברות ───────────────────────────────────────────────────────────────
async function sendLink(e) {
  e.preventDefault();
  const email = $("#req-email").value.trim().toLowerCase();
  if (!email) return;
  const btn = e.submitter ?? $("#req-login button");
  btn.disabled = true;
  say("ok", "שולחת…");
  try {
    const redirect = `${location.origin}${location.pathname}`;
    const res = await fetch(`${SUPABASE_URL}/auth/v1/otp?redirect_to=${encodeURIComponent(redirect)}`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email, create_user: false }),
    });
    // לא מגלים אם המייל קיים במערכת
    if (res.ok || res.status === 400 || res.status === 422) {
      say("ok", "אם המייל מורשה, נשלח אליו קישור התחברות. פתחי אותו מהמכשיר הזה.");
    } else if (res.status === 429) {
      say("warn", "נשלחו יותר מדי קישורים. חכי דקה ונסי שוב.");
    } else {
      say("error", "לא הצלחתי לשלוח קישור, נסי שוב");
    }
  } catch {
    say("error", "אין חיבור לשרת, נסי שוב");
  } finally {
    btn.disabled = false;
  }
}

// ── מבצעים מחברי הלוח ─────────────────────────────────────────────────────
let membersLoaded = false;
async function loadMembers() {
  if (membersLoaded) return;
  const sel = $("#req-assignee");
  try {
    const { members } = await authed(`${FN_URL}?action=members`);
    sel.replaceChildren(
      new Option("— ברירת מחדל —", ""),
      ...members.map((m) => new Option(m.name, m.id)),
    );
    membersLoaded = true;
  } catch (e) {
    sel.replaceChildren(new Option("— ברירת מחדל —", ""));
    console.warn("members", e);
  }
}

async function loadMe() {
  try {
    canUpdate = !!(await authed(`${FN_URL}?action=me`)).can_update;
  } catch (e) {
    canUpdate = false;
    console.warn("me", e);
  }
}

// ── קבצים מצורפים: כל בחירה מתווספת לרשימה (הבורר של הדפדפן מחליף את הקודמת) ──────
let picked = [];
const sameFile = (a, b) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

function renderFiles() {
  const list = $("#req-files-list");
  list.replaceChildren(
    ...picked.map((f) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = `${f.name} (${fmtSize(f.size)})`;
      name.title = f.name;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.textContent = "הסרה ✕";
      rm.setAttribute("aria-label", `הסרת ${f.name}`);
      rm.addEventListener("click", () => {
        picked = picked.filter((x) => x !== f);
        renderFiles();
        $("#req-files").focus();
      });
      li.append(name, rm);
      return li;
    }),
  );
}

function addPickedFiles(incoming) {
  const problems = [];
  for (const f of incoming) {
    if (picked.some((p) => sameFile(p, f))) continue; // אותו קובץ שנבחר שוב
    try {
      validateFiles([f]); // סוג, גודל וקובץ ריק
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      problems.push(err.message);
      continue;
    }
    if (picked.length >= MAX_FILES) {
      problems.push(`אפשר לצרף עד ${MAX_FILES} קבצים. "${f.name}" לא נוסף`);
      continue;
    }
    picked.push(f);
  }
  renderFiles();
  if (problems.length) say("error", problems.join(" · "));
  else say();
}

// ── שליחת דרישה ───────────────────────────────────────────────────────────
async function submit(e) {
  e.preventDefault();
  const form = e.currentTarget;
  const btn = form.querySelector('button[type="submit"]');
  const body = {
    action: "create",
    links: $("#req-links").value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
    title: $("#req-title").value,
    description: $("#req-description").value,
    priority: $("#req-priority").value,
    category: $("#req-category").value,
    due_date: $("#req-due").value || null,
    assignee_trello_id: $("#req-assignee").value || null,
  };
  if (!body.title.trim()) { say("error", "יש למלא כותרת"); $("#req-title").focus(); return; }
  if (!body.category) { say("error", "יש לבחור תחום"); $("#req-category").focus(); return; }
  const files = [...picked];
  try {
    validateFiles(files);
    body.links = validateLinks(body.links);
  } catch (err) {
    if (!(err instanceof ValidationError)) throw err;
    say("error", err.message);
    return;
  }
  btn.disabled = true;
  say("ok", files.length ? "מעלה קבצים ושולחת ל-Trello…" : "שולחת ל-Trello…");
  try {
    let payload = JSON.stringify(body);
    if (files.length) {
      payload = new FormData();
      payload.append("data", JSON.stringify(body));
      for (const f of files) payload.append("files", f, f.name);
    }
    const { request } = await authed(FN_URL, { method: "POST", body: payload });
    if (request.status === "sent" && request.error) {
      say("warn", `הדרישה נשלחה, אבל ${request.error}. אפשר לצרף אותם ידנית בכרטיס ב-Trello.`);
      form.reset();
    } else if (request.status === "sent") {
      say("ok", "הדרישה נשלחה ונוצר כרטיס ב-Backlog ✓");
      form.reset();
    } else {
      say("warn", "הדרישה נשמרה בלוג אבל השליחה ל-Trello נכשלה. אפשר לנסות שוב מהלוג.");
    }
    await loadLog();
  } catch (err) {
    say("error", err.message);
  } finally {
    btn.disabled = false;
  }
}

async function retry(id, btn) {
  btn.disabled = true;
  try {
    const { request } = await authed(FN_URL, { method: "POST", body: JSON.stringify({ action: "retry", id }) });
    say(request.status === "sent" ? "ok" : "warn",
      request.status === "sent" ? "הדרישה נשלחה ל-Trello ✓" : "השליחה נכשלה שוב. כדאי לבדוק את הגדרות Trello.");
    await loadLog();
  } catch (err) {
    say("error", err.message);
    btn.disabled = false;
  }
}

// ── לוג ───────────────────────────────────────────────────────────────────
const fmtDate = new Intl.DateTimeFormat("he-IL", { dateStyle: "short", timeStyle: "short" });
const fmtDay = new Intl.DateTimeFormat("he-IL", { dateStyle: "short" });

function cell(text, cls) {
  const td = document.createElement("td");
  if (cls) td.className = cls;
  td.textContent = text ?? "";
  return td;
}

function buildRow(r, seen) {
  const tr = document.createElement("tr");
  const title = document.createElement("td");
  if (r.trello_card_url) {
    const a = document.createElement("a");
    a.href = r.trello_card_url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = r.title;
    title.append(a);
  } else title.textContent = r.title;
  const att = (r.attachment_names?.length ?? 0) + (r.links?.length ?? 0);
  if (att) {
    const clip = document.createElement("span");
    clip.textContent = ` 📎${att}`;
    clip.title = [...(r.attachment_names ?? []), ...(r.links ?? [])].join("\n");
    title.append(clip);
  }

  const partial = r.status === "sent" && r.error;
  const st = cell(partial ? "⚠️ נשלח, עם הערה" : STATUS[r.status] ?? r.status, `st-${r.status}`);
  if (r.error) st.title = r.error;
  if (r.status !== "sent") {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "link";
    b.textContent = "נסי שוב";
    b.setAttribute("aria-label", `שליחה חוזרת של ${r.title}`);
    b.addEventListener("click", () => retry(r.id, b));
    st.append(" ", b);
  }

  const work = cell(WORK_STATUSES[r.work_status] ?? r.work_status, `ws-${r.work_status}`);
  if (hasNew(r, seen)) {
    const badge = document.createElement("span");
    badge.className = "new-badge";
    badge.textContent = " 🔔 עדכון חדש";
    work.append(badge);
  }
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "link";
  toggle.textContent = "היסטוריה ▾";
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-label", `היסטוריית עדכונים של ${r.title}`);
  toggle.addEventListener("click", () => toggleDetails(tr, r, work, toggle));
  const more = document.createElement("td");
  more.append(toggle);

  tr.append(
    cell(fmtDate.format(new Date(r.created_at))),
    title,
    cell(CATEGORIES[r.category] ?? "—"),
    cell(r.requester_name),
    cell(PRIORITY[r.priority] ?? r.priority, `pr-${r.priority}`),
    cell(r.due_date ? fmtDay.format(new Date(`${r.due_date}T12:00:00`)) : "—"),
    cell(r.assignee_name || "—"),
    work,
    st,
    more,
  );
  return tr;
}

// שורת סיכום קטנה: כמה דרישות בכל סטטוס (כולן, גם שהושלמו; לא מושפעת מהסינון)
function renderSummary(rows) {
  const ul = $("#req-summary");
  const count = (k) => rows.filter((r) => r.work_status === k).length;
  ul.replaceChildren(
    ...Object.entries(WORK_STATUSES).map(([k, label]) => {
      const li = document.createElement("li");
      li.className = `sum-card ws-${k}`;
      const n = document.createElement("strong");
      n.className = "sum-num";
      n.textContent = String(count(k));
      const name = document.createElement("span");
      name.className = "sum-label";
      name.textContent = label;
      li.append(n, name);
      return li;
    }),
  );
  ul.hidden = rows.length === 0;
}

// ── מיון וסינון ───────────────────────────────────────────────────────────
// מצב המיון נשמר לכל טבלה בנפרד, והסינון משותף לשתיהן. נשכחים ברענון הדף
const sorts = { "req-log": null, "req-log-done": null };
let filters = { ...EMPTY_FILTERS };

const FILTER_FIELDS = {
  category: { all: "כל התחומים", options: () => [...Object.entries(CATEGORIES), [NONE, "ללא תחום"]] },
  priority: { all: "כל הדחיפויות", options: () => Object.entries(PRIORITY) },
  work_status: { all: "כל הסטטוסים", options: () => Object.entries(WORK_STATUSES) },
  assignee: { all: "כל המבצעים", options: (rows) => [...distinct(rows, "assignee_name").map((v) => [v, v]), [NONE, "ללא מבצע/ת"]] },
  requester: { all: "כל המבקשים", options: (rows) => distinct(rows, "requester_name").map((v) => [v, v]) },
  send: { all: "כל סטטוסי השליחה", options: () => Object.entries(STATUS) },
};

function renderFilters(rows) {
  for (const [field, def] of Object.entries(FILTER_FIELDS)) {
    const sel = $(`#f-${field}`);
    sel.replaceChildren(new Option(def.all, ""), ...def.options(rows).map(([v, label]) => new Option(label, v)));
    sel.value = filters[field];
    if (sel.value !== filters[field]) { filters[field] = ""; sel.value = ""; } // הערך נעלם מהנתונים
  }
  $("#f-clear").hidden = !hasFilters(filters);
  $("#req-filters").hidden = rows.length === 0;
}

function renderSortHeaders() {
  for (const [id, sort] of Object.entries(sorts)) {
    document.querySelectorAll(`#${id} thead th`).forEach((th, i) => {
      const key = SORT_KEYS[i].key;
      const active = sort?.key === key;
      th.setAttribute("aria-sort", active ? (sort.dir === "asc" ? "ascending" : "descending") : "none");
      th.querySelector(".sort-arrow").textContent = active ? (sort.dir === "asc" ? " ▲" : " ▼") : "";
    });
  }
}

// עוטף כל כותרת בכפתור מיון (פעם אחת)
function initSortHeaders() {
  for (const id of Object.keys(sorts)) {
    document.querySelectorAll(`#${id} thead th`).forEach((th, i) => {
      const key = SORT_KEYS[i].key;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sort-btn";
      const arrow = document.createElement("span");
      arrow.className = "sort-arrow";
      btn.append(th.textContent, arrow);
      btn.addEventListener("click", () => {
        sorts[id] = nextSort(sorts[id], key);
        renderLog();
      });
      th.replaceChildren(btn);
    });
  }
}

function initFilters() {
  for (const field of Object.keys(FILTER_FIELDS)) {
    $(`#f-${field}`).addEventListener("change", (e) => {
      filters[field] = e.target.value;
      renderLog();
    });
  }
  $("#f-clear").addEventListener("click", () => {
    filters = { ...EMPTY_FILTERS };
    renderLog();
  });
}

// בונה את שתי הטבלאות מהנתונים שכבר נטענו (בלי פנייה לשרת)
function renderLog() {
  const empty = $("#req-log-empty");
  const seen = loadSeen();
  const onlyNew = $("#req-only-new").checked;
  renderFilters(logRows);
  renderSortHeaders();
  const base = onlyNew ? logRows.filter((r) => hasNew(r, seen)) : logRows;
  const shown = filterRows(base, filters);
  // פתוחות בלוג הראשי; רק "הושלם" עובר ללוג המקופל
  const open = sortRows(shown.filter((r) => r.work_status !== "done"), sorts["req-log"]);
  const done = sortRows(shown.filter((r) => r.work_status === "done"), sorts["req-log-done"]);
  $("#req-log tbody").replaceChildren(...open.map((r) => buildRow(r, seen)));
  $("#req-log-done tbody").replaceChildren(...done.map((r) => buildRow(r, seen)));
  $("#req-done").hidden = done.length === 0;
  $("#req-done-count").textContent = String(done.length);
  empty.hidden = open.length > 0;
  empty.textContent = !logRows.length
    ? "עוד אין דרישות."
    : hasFilters(filters)
      ? "אין דרישות פתוחות שתואמות לסינון."
      : onlyNew ? "אין דרישות עם עדכון חדש." : "אין דרישות פתוחות.";
}

async function loadLog() {
  const empty = $("#req-log-empty");
  try {
    logRows = await authed(
      `${SUPABASE_URL}/rest/v1/requests?select=id,created_at,requester_name,title,category,priority,due_date,assignee_trello_id,assignee_name,status,trello_card_url,error,attachment_names,links,work_status,last_update_at&order=created_at.desc&limit=${LOG_LIMIT}`,
    );
    renderSummary(logRows);
    renderLog();
  } catch (err) {
    empty.hidden = false;
    empty.textContent = err.message;
  }
}

// ── היסטוריית עדכונים וסטטוס טיפול ───────────────────────────────────────
function updateItem(u) {
  const li = document.createElement("li");
  li.className = "update";
  const head = document.createElement("div");
  head.className = "update-head";
  const who = document.createElement("strong");
  who.textContent = u.author_name;
  head.append(who, ` · ${fmtDate.format(new Date(u.created_at))}`);
  if (u.status) {
    const chip = document.createElement("span");
    chip.className = `chip ws-${u.status}`;
    chip.textContent = WORK_STATUSES[u.status];
    head.append(" ", chip);
  }
  li.append(head);
  if (u.message) {
    const p = document.createElement("p");
    p.className = "update-msg";
    p.textContent = u.message;
    li.append(p);
  }
  if (u.link) {
    const a = document.createElement("a");
    a.href = u.link;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.dir = "ltr";
    a.textContent = u.link;
    li.append(a);
  }
  return li;
}

async function loadHistory(id, list, empty) {
  try {
    const rows = await authed(
      `${SUPABASE_URL}/rest/v1/request_updates?select=id,created_at,author_name,status,message,link&request_id=eq.${id}&order=created_at.asc`,
    );
    list.replaceChildren(...rows.map(updateItem));
    empty.hidden = rows.length > 0;
    empty.textContent = "עוד אין עדכונים.";
  } catch (err) {
    empty.hidden = false;
    empty.textContent = err.message;
  }
}

function updateForm(r, workCell, list, empty) {
  const form = document.createElement("form");
  form.className = "form update-form";
  form.noValidate = true;
  const sel = document.createElement("select");
  sel.setAttribute("aria-label", "סטטוס חדש");
  sel.append(new Option("— ללא שינוי סטטוס —", ""));
  for (const [k, v] of Object.entries(WORK_STATUSES)) sel.append(new Option(v, k));
  const msg = document.createElement("textarea");
  msg.rows = 3;
  msg.maxLength = 2000;
  msg.placeholder = "עדכון, תשובה, שאלה…";
  msg.setAttribute("aria-label", "הודעה");
  const link = document.createElement("input");
  link.type = "url";
  link.dir = "ltr";
  link.placeholder = "קישור (אופציונלי) https://…";
  link.setAttribute("aria-label", "קישור");
  const btn = document.createElement("button");
  btn.type = "submit";
  btn.className = "btn";
  btn.textContent = "שמרי עדכון ▸";
  form.append(sel, msg, link, btn);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    let input;
    try {
      input = validateUpdate({ id: r.id, status: sel.value, message: msg.value, link: link.value });
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      say("error", err.message);
      return;
    }
    btn.disabled = true;
    try {
      const res = await authed(FN_URL, { method: "POST", body: JSON.stringify({ action: "update", ...input }) });
      say(res.trello_synced ? "ok" : "warn",
        res.trello_synced ? "העדכון נשמר ונוסף כתגובה בכרטיס ✓" : "העדכון נשמר, אבל לא נוסף כתגובה בכרטיס ב-Trello.");
      if (input.status) {
        r.work_status = input.status;
        workCell.textContent = WORK_STATUSES[input.status];
        workCell.className = `ws-${input.status}`;
      }
      form.reset();
      r.last_update_at = res.request?.last_update_at ?? r.last_update_at;
      markSeen(r.id, r.last_update_at);
      await loadHistory(r.id, list, empty);
    } catch (err) {
      say("error", err.message);
    } finally {
      btn.disabled = false;
    }
  });
  return form;
}

function assignForm(r, tr, list, empty) {
  const form = document.createElement("form");
  form.className = "assign-form";
  form.noValidate = true;
  const label = document.createElement("label");
  label.textContent = "מבצע/ת: ";
  const sel = document.createElement("select");
  // אותה רשימה כמו בטופס הדרישה (חברי הלוח, בלי חשבון ברירת המחדל)
  sel.replaceChildren(...[...$("#req-assignee").options].map((o) => new Option(o.text, o.value)));
  sel.value = r.assignee_trello_id ?? "";
  if (sel.value !== (r.assignee_trello_id ?? "")) sel.value = "";
  label.append(sel);
  const btn = document.createElement("button");
  btn.type = "submit";
  btn.className = "btn";
  btn.textContent = "שני מבצע/ת";
  form.append(label, btn);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try {
      const input = validateAssign({ id: r.id, assignee_trello_id: sel.value });
      const res = await authed(FN_URL, { method: "POST", body: JSON.stringify({ action: "assign", ...input }) });
      r.assignee_name = res.request.assignee_name;
      r.assignee_trello_id = res.request.assignee_trello_id;
      r.last_update_at = res.request.last_update_at ?? r.last_update_at;
      tr.children[COL.assignee].textContent = r.assignee_name || "—";
      markSeen(r.id, r.last_update_at);
      say("ok", "המבצע/ת עודכן/ה, גם בכרטיס ב-Trello ✓");
      await loadHistory(r.id, list, empty);
    } catch (err) {
      say("error", err.message);
    } finally {
      btn.disabled = false;
    }
  });
  return form;
}

function categoryForm(r, tr, list, empty) {
  const form = document.createElement("form");
  form.className = "assign-form";
  form.noValidate = true;
  const label = document.createElement("label");
  label.textContent = "תחום: ";
  const sel = document.createElement("select");
  sel.append(new Option("— בחרי תחום —", ""));
  for (const [k, v] of Object.entries(CATEGORIES)) sel.append(new Option(v, k));
  sel.value = r.category ?? "";
  label.append(sel);
  const btn = document.createElement("button");
  btn.type = "submit";
  btn.className = "btn";
  btn.textContent = "שני תחום";
  form.append(label, btn);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try {
      const input = validateCategory({ id: r.id, category: sel.value });
      const res = await authed(FN_URL, { method: "POST", body: JSON.stringify({ action: "set_category", ...input }) });
      r.category = res.request.category;
      r.last_update_at = res.request.last_update_at ?? r.last_update_at;
      tr.children[COL.category].textContent = CATEGORIES[r.category] ?? "—";
      markSeen(r.id, r.last_update_at);
      say("ok", "התחום עודכן, גם בלייבל בכרטיס ב-Trello ✓");
      await loadHistory(r.id, list, empty);
    } catch (err) {
      say("error", err.message);
    } finally {
      btn.disabled = false;
    }
  });
  return form;
}

function toggleDetails(tr, r, workCell, toggle) {
  if (tr.nextElementSibling?.classList.contains("details")) {
    tr.nextElementSibling.remove();
    toggle.setAttribute("aria-expanded", "false");
    toggle.textContent = "היסטוריה ▾";
    return;
  }
  const row = document.createElement("tr");
  row.className = "details";
  const td = document.createElement("td");
  td.colSpan = 10;
  const h = document.createElement("h3");
  h.textContent = `עדכונים: ${r.title}`;
  const list = document.createElement("ul");
  list.className = "updates";
  const empty = document.createElement("p");
  empty.className = "hint";
  empty.textContent = "עוד אין עדכונים.";
  td.append(h, list, empty);
  if (canUpdate) td.append(categoryForm(r, tr, list, empty), assignForm(r, tr, list, empty), updateForm(r, workCell, list, empty));
  row.append(td);
  tr.after(row);
  markSeen(r.id, r.last_update_at);
  workCell.querySelector(".new-badge")?.remove();
  toggle.setAttribute("aria-expanded", "true");
  toggle.textContent = "סגירה ▴";
  loadHistory(r.id, list, empty);
}

// ── כניסה למסך ────────────────────────────────────────────────────────────
let initialized = false;
export function showRequests() {
  if (!initialized) {
    initialized = true;
    $("#req-login").addEventListener("submit", sendLink);
    $("#req-form").addEventListener("submit", submit);
    $("#req-files").addEventListener("change", (e) => {
      addPickedFiles([...e.target.files]);
      e.target.value = ""; // מאפשר לבחור שוב את אותו קובץ, והרשימה היא המקור
    });
    $("#req-form").addEventListener("reset", () => {
      picked = [];
      renderFiles();
    });
    $("#req-logout").addEventListener("click", () => logout());
    $("#req-refresh").addEventListener("click", loadLog);
    $("#req-only-new").addEventListener("change", renderLog);
    initSortHeaders();
    initFilters();
    $("#req-description").addEventListener("input", (e) => {
      $("#req-count").textContent = `${e.target.value.length}/5000`;
    });
  }
  session = loadSession();
  render();
  if (pendingError) { say("error", pendingError); pendingError = ""; }
  if (configured && session) {
    loadMembers();
    loadMe().then(loadLog);
  }
}
