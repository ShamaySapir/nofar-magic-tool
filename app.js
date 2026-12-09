import { zipSync } from "./vendor/fflate.mjs";
import { splitWorkbook, mergeWorkbooks, UserError } from "./excel.js";
import { consumeAuthRedirect, showRequests } from "./requests.js";

const XLSX = window.XLSX;
const MAX_BYTES = 50 * 1024 * 1024;
const $ = (s) => document.querySelector(s);
const state = { split: [], merge: [] };

// ── Header text per tab ────────────────────────────────────────────────────
const HEADERS = {
  split: {
    subtitle: "פיצול קובץ Excel לפי העמודה הראשונה לקבצים נפרדים",
    privacy: "🔒 הקובץ נשאר במחשב שלך — הפיצול מתבצע בדפדפן ושום דבר לא נשלח לשרת.",
  },
  merge: {
    subtitle: "איחוד כמה קבצי Excel עם אותן עמודות לקובץ אחד",
    privacy: "🔒 הקבצים נשארים במחשב שלך — האיחוד מתבצע בדפדפן ושום דבר לא נשלח לשרת.",
  },
  requests: {
    subtitle: "שליחת דרישות לצוות המערכות ומעקב אחריהן",
    privacy: "📨 הדרישה נשמרת בלוג ונשלחת לצוות המערכות ב-Trello. קבצים שתצרפי יישלחו איתה ויופיעו בכרטיס.",
  },
};

// ── Tabs ───────────────────────────────────────────────────────────────────
const tabs = [...document.querySelectorAll('[role="tab"]')];
function showTab(name, focus = false) {
  for (const t of tabs) {
    const on = t.dataset.tab === name;
    t.setAttribute("aria-selected", on);
    t.tabIndex = on ? 0 : -1;
    $(`#panel-${t.dataset.tab}`).hidden = !on;
    if (on && focus) t.focus();
  }
  $("#subtitle").textContent = HEADERS[name].subtitle;
  $("#privacy").textContent = HEADERS[name].privacy;
  // במסך הדרישות העמוד מתרחב כדי שכל עמודות הלוג יופיעו בלי גלילה
  $("#main").classList.toggle("wide", name === "requests");
  history.replaceState(null, "", `#${name}`);
  setStatus([]);
  if (name === "requests") showRequests();
}
tabs.forEach((t) => t.addEventListener("click", () => showTab(t.dataset.tab)));
$(".tabs").addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const i = tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
  const step = e.key === "ArrowLeft" ? 1 : -1; // RTL: שמאלה = הלשונית הבאה
  showTab(tabs[(i + step + tabs.length) % tabs.length].dataset.tab, true);
});
consumeAuthRedirect(); // חזרה מקישור ההתחברות → #requests
window.addEventListener("hashchange", () => { if (consumeAuthRedirect()) showTab("requests"); });
const initial = location.hash.slice(1);
showTab(tabs.some((t) => t.dataset.tab === initial) ? initial : "split");

// ── Status messages ────────────────────────────────────────────────────────
function setStatus(items) {
  const box = $("#status");
  box.replaceChildren(
    ...items.map(({ kind, text }) => {
      const d = document.createElement("div");
      d.className = `msg ${kind}`;
      d.textContent = text;
      return d;
    }),
  );
}

// ── File lists ─────────────────────────────────────────────────────────────
function validExt(f) { return /\.(xlsx|xls)$/i.test(f.name); }

function addFiles(kind, fileList) {
  const problems = [];
  const accepted = [];
  for (const f of fileList) {
    if (!validExt(f)) problems.push(`${f.name}: יש לבחור קובץ Excel בלבד (.xlsx או .xls)`);
    else if (f.size > MAX_BYTES) problems.push(`${f.name}: הקובץ גדול מ-50MB`);
    else accepted.push(f);
  }
  state[kind] = kind === "split" ? accepted.slice(0, 1) : [...state[kind], ...accepted];
  renderFiles(kind);
  setStatus(problems.map((text) => ({ kind: "error", text })));
}

function renderFiles(kind) {
  const ul = $(`#${kind}-files`);
  ul.replaceChildren(
    ...state[kind].map((f, i) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = f.name;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.textContent = "הסר ✕";
      rm.setAttribute("aria-label", `הסרת ${f.name}`);
      rm.addEventListener("click", () => { state[kind].splice(i, 1); renderFiles(kind); setStatus([]); });
      li.append(name, rm);
      return li;
    }),
  );
  $(`#${kind}-run`).disabled = state[kind].length < (kind === "merge" ? 2 : 1);
}

for (const kind of ["split", "merge"]) {
  const input = $(`#${kind}-input`);
  input.addEventListener("change", () => { addFiles(kind, input.files); input.value = ""; });
  const drop = $(`[data-drop="${kind}"]`);
  for (const ev of ["dragenter", "dragover"]) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); });
  for (const ev of ["dragleave", "drop"]) drop.addEventListener(ev, () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); addFiles(kind, e.dataTransfer.files); });
}

// ── Download ───────────────────────────────────────────────────────────────
function download(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const readBuf = (f) => f.arrayBuffer();
const nextFrame = () => new Promise((r) => setTimeout(r, 30)); // let "working…" paint

async function run(kind, btn, work) {
  btn.disabled = true;
  setStatus([{ kind: "ok", text: "עובד על זה…" }]);
  await nextFrame();
  try {
    setStatus(await work());
  } catch (e) {
    console.error(e);
    setStatus([{ kind: "error", text: e instanceof UserError ? e.message : "אירעה שגיאה בלתי צפויה בעיבוד הקובץ" }]);
  } finally {
    renderFiles(kind);
  }
}

$("#split-run").addEventListener("click", (e) =>
  run("split", e.currentTarget, async () => {
    const f = state.split[0];
    const { zip, count, emptyRows } = splitWorkbook(XLSX, zipSync, await readBuf(f), f.name);
    download(zip, "split_result.zip", "application/zip");
    const out = [{ kind: "ok", text: `הפיצול הושלם — נוצרו ${count} קבצים בתוך split_result.zip` }];
    if (emptyRows) out.push({ kind: "warn", text: `${emptyRows} שורות עם תא ריק בעמודה הראשונה נשמרו בקובץ "ללא-ערך"` });
    return out;
  }),
);

$("#merge-run").addEventListener("click", (e) =>
  run("merge", e.currentTarget, async () => {
    const inputs = await Promise.all(state.merge.map(async (f) => ({ name: f.name, buffer: await readBuf(f) })));
    const { xlsx, rowCount, warnings } = mergeWorkbooks(XLSX, inputs);
    download(xlsx, "merged.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return [
      { kind: "ok", text: `האיחוד הושלם — ${rowCount} שורות מ-${inputs.length} קבצים ב-merged.xlsx` },
      ...warnings.map((text) => ({ kind: "warn", text })),
    ];
  }),
);
