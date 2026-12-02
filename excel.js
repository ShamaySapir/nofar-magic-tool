// Pure Excel split/merge logic. No DOM access, so it can be tested in Node.
// `XLSX` (SheetJS) and `zipSync` (fflate) are injected by the caller.

export const EMPTY_GROUP_NAME = "ללא-ערך";
const MAX_NAME_LENGTH = 100;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export class UserError extends Error {}

// ── Reading ────────────────────────────────────────────────────────────────
export function readSheet(XLSX, buffer, fileName = "") {
  let wb;
  try {
    wb = XLSX.read(buffer, { type: "array", cellDates: true });
  } catch {
    throw new UserError(`לא ניתן לקרוא את הקובץ ${fileName} — ודאי שזה קובץ Excel תקין`);
  }
  const ws = wb.Sheets[wb.SheetNames[0]];
  const aoa = ws
    ? XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "", blankrows: false })
    : [];
  if (aoa.length === 0) throw new UserError(`הקובץ ${fileName} ריק`);

  const width = Math.max(...aoa.map((r) => r.length));
  const pad = (r) => (r.length < width ? [...r, ...Array(width - r.length).fill("")] : r);
  const header = pad(aoa[0]).map((h) => String(h).trim());
  const rows = aoa.slice(1).map(pad);
  return { header, rows };
}

export function duplicateHeaders(header) {
  const seen = new Set();
  const dups = new Set();
  for (const h of header) {
    if (h === "") continue;
    if (seen.has(h)) dups.add(h);
    seen.add(h);
  }
  return [...dups];
}

// ── Naming ─────────────────────────────────────────────────────────────────
function cellText(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

export function sanitizeName(raw) {
  let s = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/^\s+/, "")
    .replace(/[.\s]+$/, "");
  if (s === "") s = EMPTY_GROUP_NAME;
  if (RESERVED.test(s)) s += "_";
  const chars = [...s];
  if (chars.length > MAX_NAME_LENGTH) s = chars.slice(0, MAX_NAME_LENGTH).join("");
  return s;
}

// Returns a file name (without extension) not yet in `used` (case-insensitive).
export function uniqueName(base, used) {
  let name = base;
  let n = 2;
  while (used.has(name.toLowerCase())) name = `${base} (${n++})`;
  used.add(name.toLowerCase());
  return name;
}

// ── Writing ────────────────────────────────────────────────────────────────
function toXlsxBytes(XLSX, aoa) {
  const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true, dateNF: "yyyy-mm-dd" });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx", cellDates: true }));
}

// ── Split ──────────────────────────────────────────────────────────────────
// Returns { zip: Uint8Array, count, emptyRows }.
export function splitWorkbook(XLSX, zipSync, buffer, fileName) {
  const { header, rows } = readSheet(XLSX, buffer, fileName);
  if (rows.length === 0) throw new UserError("הקובץ מכיל רק שורת כותרת — אין מה לפצל");

  const groups = new Map(); // key -> rows, in first-appearance order
  let emptyRows = 0;
  for (const row of rows) {
    const key = cellText(row[0]);
    if (key.trim() === "") emptyRows++;
    const k = key.trim() === "" ? "" : key;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }

  const used = new Set();
  const files = {};
  for (const [key, groupRows] of groups) {
    const name = uniqueName(sanitizeName(key), used);
    files[`${name}.xlsx`] = toXlsxBytes(XLSX, [header, ...groupRows]);
  }
  return { zip: zipSync(files, { level: 6 }), count: groups.size, emptyRows };
}

// ── Merge ──────────────────────────────────────────────────────────────────
// `inputs`: [{ name, buffer }]. Returns { xlsx: Uint8Array, rowCount, warnings }.
export function mergeWorkbooks(XLSX, inputs) {
  if (inputs.length < 2) throw new UserError("יש לבחור לפחות שני קבצי Excel לאיחוד");

  const sheets = inputs.map((f) => ({ name: f.name, ...readSheet(XLSX, f.buffer, f.name) }));

  const warnings = [];
  for (const s of sheets) {
    const dups = duplicateHeaders(s.header);
    if (dups.length) {
      warnings.push(`בקובץ ${s.name} יש כותרות כפולות: ${dups.join(", ")} — האיחוד נעשה לפי סדר העמודות`);
    }
  }

  const ref = sheets[0];
  const mismatched = sheets
    .slice(1)
    .filter((s) => s.header.length !== ref.header.length || s.header.some((h, i) => h !== ref.header[i]));
  if (mismatched.length) {
    throw new UserError(
      "אי-התאמה בעמודות!\n" +
        `קובץ ייחוס: ${ref.name}\n` +
        "קבצים עם עמודות שונות:\n" +
        mismatched.map((s) => `  - ${s.name}`).join("\n"),
    );
  }

  const allRows = sheets.flatMap((s) => s.rows);
  return { xlsx: toXlsxBytes(XLSX, [ref.header, ...allRows]), rowCount: allRows.length, warnings };
}
