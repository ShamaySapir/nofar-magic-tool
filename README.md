# כלי Excel — פיצול ואיחוד

Static site (GitHub Pages). Split an Excel file by its first column into a ZIP, or merge several Excel files with identical headers. Runs entirely in the browser; files are never uploaded.

- `index.html`, `style.css`, `app.js` — UI
- `excel.js` — split/merge logic (no DOM; tested in Node)
- `vendor/` — SheetJS CE and fflate, see `vendor/README.md`
- Tests: `node test/test.mjs`
- Local preview: `python3 -m http.server` and open http://localhost:8000
