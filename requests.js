// מסך דרישות: התחברות בקישור למייל, שליחת דרישה ל-Trello דרך Supabase, ולוג.
// אין כאן שום מפתח סודי — המפתחות של Trello יושבים רק ב-Edge Function.

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { validateFiles, validateLinks, ValidationError } from "./supabase/functions/_shared/request-logic.js";

const $ = (s) => document.querySelector(s);
const SESSION_KEY = "nmt-session";
const FN_URL = `${SUPABASE_URL}/functions/v1/requests`;
const configured = !SUPABASE_URL.includes("YOUR-PROJECT") && !SUPABASE_ANON_KEY.startsWith("YOUR-");

const PRIORITY = { low: "נמוכה", normal: "רגילה", high: "גבוהה", urgent: "דחוף" };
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
    due_date: $("#req-due").value || null,
    assignee_trello_id: $("#req-assignee").value || null,
  };
  if (!body.title.trim()) { say("error", "יש למלא כותרת"); $("#req-title").focus(); return; }
  const files = [...$("#req-files").files];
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

async function loadLog() {
  const tbody = $("#req-log tbody");
  const empty = $("#req-log-empty");
  try {
    const rows = await authed(
      `${SUPABASE_URL}/rest/v1/requests?select=id,created_at,requester_name,title,priority,due_date,assignee_name,status,trello_card_url,error,attachment_names,links&order=created_at.desc&limit=200`,
    );
    tbody.replaceChildren(
      ...rows.map((r) => {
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
        const st = cell(partial ? "⚠️ נשלח, ללא חלק מהקבצים" : STATUS[r.status] ?? r.status, `st-${r.status}`);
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

        tr.append(
          cell(fmtDate.format(new Date(r.created_at))),
          title,
          cell(r.requester_name),
          cell(PRIORITY[r.priority] ?? r.priority, `pr-${r.priority}`),
          cell(r.due_date ? fmtDay.format(new Date(`${r.due_date}T12:00:00`)) : "—"),
          cell(r.assignee_name || "—"),
          st,
        );
        return tr;
      }),
    );
    empty.hidden = rows.length > 0;
    empty.textContent = "עוד אין דרישות.";
  } catch (err) {
    empty.hidden = false;
    empty.textContent = err.message;
  }
}

// ── כניסה למסך ────────────────────────────────────────────────────────────
let initialized = false;
export function showRequests() {
  if (!initialized) {
    initialized = true;
    $("#req-login").addEventListener("submit", sendLink);
    $("#req-form").addEventListener("submit", submit);
    $("#req-logout").addEventListener("click", () => logout());
    $("#req-refresh").addEventListener("click", loadLog);
    $("#req-description").addEventListener("input", (e) => {
      $("#req-count").textContent = `${e.target.value.length}/5000`;
    });
  }
  session = loadSession();
  render();
  if (pendingError) { say("error", pendingError); pendingError = ""; }
  if (configured && session) {
    loadMembers();
    loadLog();
  }
}
