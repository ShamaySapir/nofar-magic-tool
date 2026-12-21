// Edge Function: דרישות → Trello + לוג ב-Postgres
//
// GET  ?action=members            → חברי הלוח ב-Trello (לבחירת מבצע/ת)
// POST {action:"create", ...}     → שמירה בלוג ופתיחת כרטיס (JSON, או multipart עם קבצים:
//                                   שדה data = ה-JSON, ושדות files = הקבצים)
// POST {action:"retry", id}       → ניסיון חוזר לדרישה שנכשלה
// GET  ?action=me                 → הרשאות המשתמשת (can_update)
// POST {action:"update", id, status?, message?, link?} → עדכון טיפול (רק can_update)
//
// המפתחות של Trello נשמרים רק כ-Secrets של Supabase ולא מגיעים לדפדפן.

import {
  buildCard,
  CATEGORIES,
  buildComment,
  corsHeaders,
  linkLabel,
  MAX_FILE_BYTES,
  MAX_FILES,
  RATE_LIMIT_PER_HOUR,
  shortError,
  UPDATES_PER_HOUR,
  validateAssign,
  validateCategory,
  validateFiles,
  validateLinks,
  validateRequest,
  validateUpdate,
  ValidationError,
} from "../_shared/request-logic.js";

const env = (name: string, required = true) => {
  const v = Deno.env.get(name) ?? "";
  if (required && !v) throw new Error(`Missing env ${name}`);
  return v;
};

const SUPABASE_URL = env("SUPABASE_URL");
const SERVICE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const TRELLO = "https://api.trello.com/1";

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Row = Record<string, any>;

// ── עזרים ל-PostgREST עם service role ─────────────────────────────────────
async function db(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    console.error("db error", res.status, text);
    throw new HttpError(500, "שגיאה בשמירת הנתונים");
  }
  return text ? JSON.parse(text) : null;
}

// ── אימות: משתמשת מחוברת וחברת צוות פעילה ────────────────────────────────
async function authenticate(req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "יש להתחבר");
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new HttpError(401, "ההתחברות פגה, יש להתחבר מחדש");
  const user = await res.json();
  const email = String(user.email ?? "").toLowerCase();
  const rows = await db(
    `team_members?select=display_name,can_update&active=is.true&email=eq.${encodeURIComponent(email)}`,
  );
  if (!rows?.length) throw new HttpError(403, "אין לך הרשאה לשלוח דרישות");
  return {
    id: user.id as string,
    email,
    name: rows[0].display_name as string,
    canUpdate: rows[0].can_update === true,
  };
}

// ── Trello ────────────────────────────────────────────────────────────────
function trelloAuth() {
  return `key=${encodeURIComponent(env("TRELLO_KEY"))}&token=${encodeURIComponent(env("TRELLO_TOKEN"))}`;
}

async function boardMembers(): Promise<{ id: string; name: string; username: string }[]> {
  const res = await fetch(
    `${TRELLO}/boards/${encodeURIComponent(env("TRELLO_BOARD_ID"))}/members?fields=fullName,username&${trelloAuth()}`,
  );
  if (!res.ok) {
    console.error("trello members", res.status, await res.text());
    throw new HttpError(502, "לא הצלחתי לטעון את חברי הלוח מ-Trello");
  }
  const members = await res.json();
  return members
    .map((m: Row) => ({ id: m.id, name: m.fullName || m.username, username: String(m.username ?? "") }))
    .sort((a: Row, b: Row) => a.name.localeCompare(b.name, "he"));
}

// מזהה הרשימה: TRELLO_LIST_ID אם הוגדר, אחרת לפי השם (ברירת מחדל Backlog)
let listIdCache = "";
async function listId(): Promise<string> {
  if (listIdCache) return listIdCache;
  const fixed = env("TRELLO_LIST_ID", false);
  if (fixed) return (listIdCache = fixed);
  const name = (env("TRELLO_LIST_NAME", false) || "Backlog").trim().toLowerCase();
  const res = await fetch(
    `${TRELLO}/boards/${encodeURIComponent(env("TRELLO_BOARD_ID"))}/lists?filter=open&fields=name&${trelloAuth()}`,
  );
  if (!res.ok) throw new Error(shortError(res.status, await res.text()));
  const list = (await res.json()).find((l: Row) => String(l.name).trim().toLowerCase() === name);
  if (!list) throw new Error(`Trello: לא נמצאה רשימה בשם "${name}" בלוח`);
  return (listIdCache = list.id);
}

async function attachToCard(cardId: string, init: RequestInit): Promise<boolean> {
  try {
    const res = await fetch(`${TRELLO}/cards/${cardId}/attachments?${trelloAuth()}`, { method: "POST", ...init });
    if (!res.ok) console.error("trello attach", res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error("trello attach", e);
    return false;
  }
}

// מצרף קישורים וקבצים לכרטיס. מחזיר את מה שלא הצליח לצרף.
async function attachAll(cardId: string, row: Row, files: { file: File; name: string }[]): Promise<string[]> {
  const failed: string[] = [];
  for (const href of row.links ?? []) {
    const ok = await attachToCard(cardId, {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: href, name: linkLabel(href) }),
    });
    if (!ok) failed.push(linkLabel(href));
  }
  for (const { file, name } of files) {
    const fd = new FormData();
    fd.append("file", file, name);
    fd.append("name", name);
    if (!(await attachToCard(cardId, { body: fd }))) failed.push(name);
  }
  // קבצים שנשמרו בדרישה אבל לא הגיעו איתה (ניסיון חוזר) לא ניתנים לצירוף
  const sent = new Set(files.map((f) => f.name));
  for (const n of row.attachment_names ?? []) if (!sent.has(n)) failed.push(n);
  return failed;
}

async function sendToTrello(row: Row, files: { file: File; name: string }[] = []): Promise<Row> {
  const card: Row = buildCard(row, { toolUrl: env("TOOL_URL", false) });
  if (!card.due) delete card.due;
  if (!card.idMembers.length) delete card.idMembers;
  // לייבל התחום. אם אין לייבל כזה בלוח, הכרטיס נוצר בלי לייבל והדרישה מסומנת בהערה
  let labelNote = "";
  if (row.category) {
    try {
      const lid = await categoryLabelId(row.category);
      if (lid) card.idLabels = [lid];
      else labelNote = `לא נמצא לייבל "${CATEGORIES[row.category as keyof typeof CATEGORIES]}" בלוח`;
    } catch (e) {
      console.error("category label lookup failed", e);
      labelNote = "הלייבל של התחום לא הוצמד";
    }
  }
  let patch: Row;
  try {
    const res = await fetch(`${TRELLO}/cards?${trelloAuth()}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idList: await listId(), pos: "top", ...card }),
    });
    if (res.ok) {
      const c = await res.json();
      const failed = await attachAll(c.id, row, files);
      patch = {
        status: "sent",
        trello_card_id: c.id,
        trello_card_url: c.shortUrl ?? c.url,
        error: [failed.length ? `הכרטיס נוצר אבל לא צורפו: ${failed.join(", ").slice(0, 300)}` : "", labelNote].filter(Boolean).join(" · ") || null,
      };
    } else {
      patch = { status: "failed", error: shortError(res.status, await res.text()) };
    }
  } catch (e) {
    const msg = String((e as Error)?.message ?? e).slice(0, 200);
    patch = { status: "failed", error: msg.startsWith("Trello") ? msg : `Trello: ${msg}` };
  }
  const [updated] = await db(`requests?id=eq.${row.id}`, {
    method: "PATCH",
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
  return updated;
}

// שם המשתמש ב-Trello של חשבון ברירת המחדל (באותיות קטנות)
function defaultAssigneeName(): string {
  return (env("TRELLO_DEFAULT_ASSIGNEE", false) || "tzhalcity").trim().toLowerCase();
}

// מבצע/ת: מי שנבחר/ה, ואם לא נבחר/ה אף אחד/ת, חשבון ברירת המחדל של הצוות
// (TRELLO_DEFAULT_ASSIGNEE, שם משתמש ב-Trello; ברירת מחדל tzhalcity). אם החשבון לא נמצא בלוח,
// הדרישה נשארת בלי מבצע/ת ולא נכשלת.
async function resolveAssignee(chosen: string | null): Promise<{ id: string | null; name: string | null }> {
  if (chosen) {
    const m = (await boardMembers()).find((x) => x.id === chosen);
    if (!m) throw new ValidationError("המבצע/ת שנבחר/ה אינו/ה חבר/ה בלוח");
    return { id: m.id, name: m.name };
  }
  const wanted = defaultAssigneeName();
  try {
    const d = (await boardMembers()).find((x) => x.username.toLowerCase() === wanted);
    if (d) return { id: d.id, name: `${d.name} (ברירת מחדל)` };
    console.error("default assignee not on board", wanted);
  } catch (e) {
    console.error("default assignee lookup failed", e);
  }
  return { id: null, name: null };
}

// לייבלים של הלוח לפי שם. הם נוצרים ידנית בלוח (רשויות, תוכניות, גאנט, מערכות)
async function boardLabels(): Promise<{ id: string; name: string }[]> {
  const res = await fetch(
    `${TRELLO}/boards/${encodeURIComponent(env("TRELLO_BOARD_ID"))}/labels?fields=name&limit=1000&${trelloAuth()}`,
  );
  if (!res.ok) {
    console.error("trello labels", res.status, await res.text());
    throw new HttpError(502, "לא הצלחתי לטעון את הלייבלים מ-Trello");
  }
  return await res.json();
}

async function categoryLabelId(category: string): Promise<string | null> {
  const name = CATEGORIES[category as keyof typeof CATEGORIES];
  return (await boardLabels()).find((l) => l.name.trim() === name)?.id ?? null;
}

// ── פעולות ────────────────────────────────────────────────────────────────
async function create(user: { id: string; name: string }, body: Row, files: File[] = []) {
  const input = validateRequest(body);
  const links = validateLinks(body.links);
  const names = validateFiles(files.map((f) => ({ name: f.name, size: f.size })));

  const since = new Date(Date.now() - 3600_000).toISOString();
  const recent = await db(
    `requests?select=id&created_by=eq.${user.id}&created_at=gte.${encodeURIComponent(since)}&limit=${RATE_LIMIT_PER_HOUR + 1}`,
  );
  if (recent.length >= RATE_LIMIT_PER_HOUR) throw new HttpError(429, "נשלחו יותר מדי דרישות בשעה האחרונה, נסי שוב מאוחר יותר");

  // מבצע/ת: מי שנבחר/ה בטופס, ואם לא נבחר/ה אף אחד/ת, חשבון ברירת המחדל של הצוות
  const { id: assigneeId, name: assignee_name } = await resolveAssignee(input.assignee_trello_id);
  input.assignee_trello_id = assigneeId;

  const [row] = await db("requests", {
    method: "POST",
    body: JSON.stringify({
      ...input,
      links,
      attachment_names: names,
      assignee_name,
      created_by: user.id,
      requester_name: user.name,
    }),
  });
  return await sendToTrello(row, files.map((file, i) => ({ file, name: names[i] })));
}

// עדכון טיפול: שומר בהיסטוריה, מעדכן את הסטטוס הנוכחי ומוסיף תגובה בכרטיס ב-Trello
async function addUpdate(user: { id: string; name: string; canUpdate: boolean }, body: Row) {
  if (!user.canUpdate) throw new HttpError(403, "אין לך הרשאה לעדכן סטטוס");
  const input = validateUpdate(body);

  const since = new Date(Date.now() - 3600_000).toISOString();
  const recent = await db(
    `request_updates?select=id&created_by=eq.${user.id}&created_at=gte.${encodeURIComponent(since)}&limit=${UPDATES_PER_HOUR + 1}`,
  );
  if (recent.length >= UPDATES_PER_HOUR) throw new HttpError(429, "בוצעו יותר מדי עדכונים בשעה האחרונה");

  const [req] = await db(`requests?id=eq.${input.id}&select=id,trello_card_id`);
  if (!req) throw new HttpError(404, "הדרישה לא נמצאה");

  const [update] = await db("request_updates", {
    method: "POST",
    body: JSON.stringify({
      request_id: input.id,
      created_by: user.id,
      author_name: user.name,
      status: input.status,
      message: input.message,
      link: input.link,
    }),
  });
  // last_update_at: לסימון "עדכון חדש" באתר; עובדת גם לעדכון בלי שינוי סטטוס
  const now = new Date().toISOString();
  const [request] = await db(`requests?id=eq.${input.id}`, {
    method: "PATCH",
    body: JSON.stringify({
      ...(input.status ? { work_status: input.status } : {}),
      last_update_at: update.created_at ?? now,
      updated_at: now,
    }),
  });
  // תגובה בכרטיס: מאמץ סביר, כישלון לא מבטל את העדכון
  let trello_synced = false;
  if (req.trello_card_id) {
    try {
      const res = await fetch(`${TRELLO}/cards/${req.trello_card_id}/actions/comments?${trelloAuth()}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: buildComment(input, user.name) }),
      });
      trello_synced = res.ok;
      if (!res.ok) console.error("trello comment", res.status, (await res.text()).slice(0, 200));
    } catch (e) {
      console.error("trello comment", e);
    }
  }
  return { request, update, trello_synced };
}

// שינוי מבצע/ת של דרישה קיימת: מעדכן את הכרטיס ב-Trello ואת הלוג, ורושם בהיסטוריה
async function assign(user: { id: string; name: string; canUpdate: boolean }, body: Row) {
  if (!user.canUpdate) throw new HttpError(403, "אין לך הרשאה לשנות מבצע/ת");
  const input = validateAssign(body);
  const [req] = await db(`requests?id=eq.${input.id}&select=id,trello_card_id`);
  if (!req) throw new HttpError(404, "הדרישה לא נמצאה");

  const who = await resolveAssignee(input.assignee_trello_id);
  if (req.trello_card_id) {
    // idMembers מחליף את כל חברי הכרטיס. אם Trello נכשל, לא משנים כלום בלוג
    const res = await fetch(`${TRELLO}/cards/${req.trello_card_id}?${trelloAuth()}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idMembers: who.id ?? "" }),
    });
    if (!res.ok) {
      console.error("trello assign", res.status, (await res.text()).slice(0, 200));
      throw new HttpError(502, "לא הצלחנו לעדכן את המבצע/ת בכרטיס ב-Trello");
    }
  }
  const now = new Date().toISOString();
  const [update] = await db("request_updates", {
    method: "POST",
    body: JSON.stringify({
      request_id: input.id,
      created_by: user.id,
      author_name: user.name,
      status: null,
      message: who.name ? `המבצע/ת שונה ל-${who.name}` : "המבצע/ת הוסר/ה (אין מבצע/ת)",
      link: null,
    }),
  });
  const [request] = await db(`requests?id=eq.${input.id}`, {
    method: "PATCH",
    body: JSON.stringify({
      assignee_trello_id: who.id,
      assignee_name: who.name,
      last_update_at: update.created_at ?? now,
      updated_at: now,
    }),
  });
  return { request, update };
}

// שינוי תחום של דרישה קיימת: מחליף את לייבל התחום בכרטיס ב-Trello, מעדכן את הלוג ורושם בהיסטוריה
async function setCategory(user: { id: string; name: string; canUpdate: boolean }, body: Row) {
  if (!user.canUpdate) throw new HttpError(403, "אין לך הרשאה לשנות תחום");
  const input = validateCategory(body);
  const [req] = await db(`requests?id=eq.${input.id}&select=id,trello_card_id`);
  if (!req) throw new HttpError(404, "הדרישה לא נמצאה");
  const label = CATEGORIES[input.category as keyof typeof CATEGORIES];

  if (req.trello_card_id) {
    const all = await boardLabels();
    const wantedId = all.find((l) => l.name.trim() === label)?.id;
    if (!wantedId) throw new HttpError(409, `לא נמצא לייבל "${label}" בלוח ב-Trello`);
    const cardRes = await fetch(`${TRELLO}/cards/${req.trello_card_id}?fields=idLabels&${trelloAuth()}`);
    if (!cardRes.ok) throw new HttpError(502, "לא הצלחנו לקרוא את הכרטיס ב-Trello");
    const current: string[] = (await cardRes.json()).idLabels ?? [];
    // מסירים לייבלי תחום אחרים ומשאירים את שאר הלייבלים של הכרטיס
    const categoryNames = new Set(Object.values(CATEGORIES));
    const categoryIds = new Set(all.filter((l) => categoryNames.has(l.name.trim())).map((l) => l.id));
    const next = [...current.filter((id) => !categoryIds.has(id)), wantedId];
    const res = await fetch(`${TRELLO}/cards/${req.trello_card_id}?${trelloAuth()}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idLabels: next.join(",") }),
    });
    if (!res.ok) {
      console.error("trello category", res.status, (await res.text()).slice(0, 200));
      throw new HttpError(502, "לא הצלחנו לעדכן את התחום בכרטיס ב-Trello");
    }
  }
  const now = new Date().toISOString();
  const [update] = await db("request_updates", {
    method: "POST",
    body: JSON.stringify({
      request_id: input.id,
      created_by: user.id,
      author_name: user.name,
      status: null,
      message: `התחום שונה ל-${label}`,
      link: null,
    }),
  });
  const [request] = await db(`requests?id=eq.${input.id}`, {
    method: "PATCH",
    body: JSON.stringify({ category: input.category, last_update_at: update.created_at ?? now, updated_at: now }),
  });
  return { request, update };
}

async function retry(body: Row) {
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError("מזהה לא תקין");
  const [row] = await db(`requests?id=eq.${id}&select=*`);
  if (!row) throw new HttpError(404, "הדרישה לא נמצאה");
  if (row.status === "sent") return row;
  // דרישה ב"בשליחה" עשויה עדיין להיות בדרך — לא שולחים פעמיים
  if (row.status === "pending" && Date.now() - Date.parse(row.updated_at) < 120_000) {
    throw new HttpError(409, "הדרישה עדיין בשליחה, נסי שוב בעוד דקה");
  }
  return await sendToTrello(row);
}

// ── שרת ───────────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  const cors = corsHeaders(req.headers.get("Origin"), Deno.env.get("ALLOWED_ORIGINS"));
  const json = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (!cors["Access-Control-Allow-Origin"] && req.headers.get("Origin")) return json(403, { error: "מקור לא מורשה" });

  try {
    const user = await authenticate(req);
    const url = new URL(req.url);

    if (req.method === "GET" && url.searchParams.get("action") === "me") {
      return json(200, { can_update: user.canUpdate, name: user.name });
    }
    if (req.method === "GET" && url.searchParams.get("action") === "members") {
      // חשבון ברירת המחדל מייצג "ללא מבצע/ת", ולכן לא מוצע לבחירה
      const wanted = defaultAssigneeName();
      const members = (await boardMembers()).filter((m) => m.username.toLowerCase() !== wanted);
      return json(200, { members: members.map(({ id, name }) => ({ id, name })) });
    }
    if (req.method === "POST") {
      let body: Row | null = null;
      let files: File[] = [];
      if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
        // חסימה מוקדמת של בקשות גדולות מדי, לפני קריאת הגוף לזיכרון
        const len = Number(req.headers.get("content-length") ?? 0);
        if (len > MAX_FILES * MAX_FILE_BYTES + 1_000_000) throw new HttpError(413, "הקבצים גדולים מדי");
        const fd = await req.formData().catch(() => null);
        body = fd ? (() => { try { return JSON.parse(String(fd.get("data") ?? "")); } catch { return null; } })() : null;
        files = fd ? fd.getAll("files").filter((f): f is File => f instanceof File) : [];
      } else {
        body = await req.json().catch(() => null);
      }
      if (body?.action === "create") return json(200, { request: await create(user, body, files) });
      if (body?.action === "update") return json(200, await addUpdate(user, body));
      if (body?.action === "assign") return json(200, await assign(user, body));
      if (body?.action === "set_category") return json(200, await setCategory(user, body));
      if (body?.action === "retry") return json(200, { request: await retry(body) });
    }
    return json(400, { error: "פעולה לא מוכרת" });
  } catch (e) {
    if (e instanceof ValidationError) return json(400, { error: e.message });
    if (e instanceof HttpError) return json(e.status, { error: e.message });
    console.error(e);
    return json(500, { error: "שגיאה בלתי צפויה" });
  }
});
