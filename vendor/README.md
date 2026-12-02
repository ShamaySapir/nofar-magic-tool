# Vendored libraries (no CDN at runtime)

| File | Source | Version | License |
|---|---|---|---|
| `xlsx.full.min.js` | https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js | SheetJS CE 0.20.3 | Apache-2.0 (`XLSX-LICENSE`) |
| `fflate.mjs` | https://cdn.jsdelivr.net/npm/fflate@0.8.3/esm/browser.js | fflate 0.8.3 | MIT (`FFLATE-LICENSE`) |

SHA-384:
- xlsx.full.min.js `127c98d3f1921d0192c5280cc1a20fcd21126eaa0e2d27b17e748c37600ffb7f429269fddacb700016729ead49cb3753`
- fflate.mjs `a8460652ea63ba759f890acc8c1050f17617d37310c0dc46649b8f93146bff9bc4ad0c106706ea681c64fe98ef580c7a`

Do not use the `xlsx` package from npm — it is stale (0.18.5) with known vulnerabilities. SheetJS publishes current builds only on cdn.sheetjs.com.
