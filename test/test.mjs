import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { zipSync, unzipSync } from "../vendor/fflate.mjs";
import { splitWorkbook, mergeWorkbooks, readSheet, sanitizeName, UserError } from "../excel.js";

const XLSX = createRequire(import.meta.url)("../vendor/xlsx.full.min.js");

const book = (aoa) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "S");
  const u8 = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
};
const names = (zip) => Object.keys(unzipSync(zip));
const read = (u8) => readSheet(XLSX, u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

t("split groups by first column in order, header repeated", () => {
  const r = splitWorkbook(XLSX, zipSync, book([["עיר", "שם"], ["חיפה", "א"], ["עכו", "ב"], ["חיפה", "ג"]]), "x.xlsx");
  assert.deepEqual(names(r.zip), ["חיפה.xlsx", "עכו.xlsx"]);
  const f = read(unzipSync(r.zip)["חיפה.xlsx"]);
  assert.deepEqual(f.header, ["עיר", "שם"]);
  assert.equal(f.rows.length, 2);
});

t("numeric keys have no .0, leading-zero text preserved", () => {
  const r = splitWorkbook(XLSX, zipSync, book([["id", "phone"], [1, "0501234567"], [2, "0527654321"]]), "x.xlsx");
  assert.deepEqual(names(r.zip), ["1.xlsx", "2.xlsx"]);
  assert.equal(read(unzipSync(r.zip)["1.xlsx"]).rows[0][1], "0501234567");
});

t("empty first cells go to a separate file, nothing lost", () => {
  const r = splitWorkbook(XLSX, zipSync, book([["a", "b"], ["x", 1], ["", 2], [null, 3]]), "x.xlsx");
  assert.deepEqual(names(r.zip).sort(), ["x.xlsx", "ללא-ערך.xlsx"].sort());
  assert.equal(read(unzipSync(r.zip)["ללא-ערך.xlsx"]).rows.length, 2);
  assert.equal(r.emptyRows, 2);
});

t("colliding names get (2)", () => {
  const r = splitWorkbook(XLSX, zipSync, book([["a"], ["א/ב"], ["א:ב"], ["Tel"], ["tel"]]), "x.xlsx");
  assert.deepEqual(names(r.zip), ["א-ב.xlsx", "א-ב (2).xlsx", "Tel.xlsx", "tel (2).xlsx"]);
});

t("sanitize: reserved, dots, empty, long", () => {
  assert.equal(sanitizeName("CON"), "CON_");
  assert.equal(sanitizeName(".."), "ללא-ערך");
  assert.equal(sanitizeName("a.  "), "a");
  assert.equal([...sanitizeName("x".repeat(300))].length, 100);
});

t("split header-only and empty files give friendly errors", () => {
  assert.throws(() => splitWorkbook(XLSX, zipSync, book([["a", "b"]]), "x.xlsx"), UserError);
  assert.throws(() => splitWorkbook(XLSX, zipSync, new ArrayBuffer(8), "bad.xlsx"), UserError);
});

t("merge stacks rows, header from first file", () => {
  const r = mergeWorkbooks(XLSX, [
    { name: "a.xlsx", buffer: book([["x", "y"], [1, 2]]) },
    { name: "b.xlsx", buffer: book([["x", "y"], [3, 4], [5, 6]]) },
  ]);
  assert.equal(r.rowCount, 3);
  assert.deepEqual(read(r.xlsx).rows, [[1, 2], [3, 4], [5, 6]]);
});

t("merge treats header 1 and '1' as equal", () => {
  const r = mergeWorkbooks(XLSX, [
    { name: "a.xlsx", buffer: book([[1, 2], ["p", "q"]]) },
    { name: "b.xlsx", buffer: book([["1", "2"], ["r", "s"]]) },
  ]);
  assert.equal(r.rowCount, 2);
});

t("merge mismatch -> Hebrew multi-line error naming the file", () => {
  try {
    mergeWorkbooks(XLSX, [
      { name: "a.xlsx", buffer: book([["x", "y"], [1, 2]]) },
      { name: "b.xlsx", buffer: book([["y", "x"], [1, 2]]) },
    ]);
    assert.fail("should throw");
  } catch (e) {
    assert.ok(e instanceof UserError);
    assert.match(e.message, /אי-התאמה בעמודות/);
    assert.match(e.message, /- b\.xlsx/);
  }
});

t("merge with repeated headers works and warns", () => {
  const r = mergeWorkbooks(XLSX, [
    { name: "a.xlsx", buffer: book([[1, 2, 1, 2], [9, 9, 9, 9]]) },
    { name: "b.xlsx", buffer: book([[1, 2, 1, 2], [8, 8, 8, 8]]) },
  ]);
  assert.equal(r.rowCount, 2);
  assert.equal(r.warnings.length, 2);
});

t("merge needs 2 files", () => {
  assert.throws(() => mergeWorkbooks(XLSX, [{ name: "a", buffer: book([["x"], [1]]) }]), UserError);
});

console.log(`\n${n} tests passed`);
