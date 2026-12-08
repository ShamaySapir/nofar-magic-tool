# כלי Excel — פיצול, איחוד ודרישות

Static site (GitHub Pages). Split an Excel file by its first column into a ZIP, or merge several Excel files with identical headers — entirely in the browser; Excel files are never uploaded.

The **📝 דרישות** tab lets team members (Nofar, Rinat or a substitute) submit a requirement. It is logged in Supabase and opened as a card in the `Backlog` list of the systems team's Trello board.

- `index.html`, `style.css`, `app.js` — UI
- `excel.js` — split/merge logic (no DOM; tested in Node)
- `requests.js`, `config.js` — requirements tab (magic-link login, form, log)
- `supabase/migrations/` — tables, RLS, keep-alive
- `supabase/functions/requests/` — Edge Function: Trello calls (holds the Trello secrets)
- `supabase/functions/_shared/request-logic.js` — validation and card building (tested in Node)
- `scripts/trello-setup.mjs` — one-time Trello setup (creates `Backlog`, prints IDs)
- `vendor/` — SheetJS CE and fflate, see `vendor/README.md`
- Tests: `node test/test.mjs && node test/requests.test.mjs`
- Local preview: `python3 -m http.server` and open http://localhost:8000

## איך זה בנוי

```
דפדפן (GitHub Pages) ──התחברות בקישור למייל──▶ Supabase Auth
        │ קריאת הלוג (RLS: רק חברות צוות)  ──▶ Postgres: requests
        └ שליחת דרישה ──▶ Edge Function "requests" ──▶ Trello API
                              (TRELLO_KEY/TOKEN רק כאן)
```

אין באתר שום מפתח סודי. `config.js` מכיל רק את כתובת הפרויקט ואת המפתח הציבורי (anon/publishable) של Supabase, שנועדו להיות גלויים.

## הקמה (פעם אחת)

### 1. Trello
1. מומלץ: לפתוח משתמש Trello ייעודי (למשל "מערכת דרישות") ולצרף אותו **רק** ללוח הזה. הטוקן פועל בשם המשתמש ובכל הלוחות שלו.
2. ליצור בלוח רשימה בשם `Backlog` (הפונקציה מוצאת אותה לפי השם).
3. מחוברת כמשתמש הייעודי: https://trello.com/power-ups/admin → New → Power-Up פרטי → **API key** → ליצור **Token**.
4. (אופציונלי) `TRELLO_KEY=... TRELLO_TOKEN=... node scripts/trello-setup.mjs` — בודק את הגישה, יוצר את `Backlog` אם חסרה ומדפיס את המזהים.

### 2. Supabase
1. Authentication → Sign In / Providers → Email: מופעל. **לכבות** "Allow new users to sign up".
2. Authentication → URL Configuration: Site URL = `https://shamaysapir.github.io/nofar-magic-tool/`, ולהוסיף אותו (ו-`http://localhost:8000/` לבדיקות) ל-Redirect URLs.
3. Secrets של הפונקציה (Edge Functions → Secrets, או `supabase secrets set`):

   | שם | ערך |
   |---|---|
   | `TRELLO_KEY`, `TRELLO_TOKEN` | משלב 1 |
   | `TRELLO_BOARD_ID` | `sM8qknZc` (מתוך כתובת הלוח) |
   | `TRELLO_LIST_NAME` (אופציונלי) | ברירת מחדל `Backlog`. או `TRELLO_LIST_ID` למזהה קבוע |
   | `ALLOWED_ORIGINS` | `https://shamaysapir.github.io,http://localhost:8000` |
   | `TOOL_URL` | `https://shamaysapir.github.io/nofar-magic-tool/#requests` |

### 3. GitHub → Settings → Secrets and variables → Actions

| שם | מאיפה |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | supabase.com → Account → Access Tokens |
| `SUPABASE_PROJECT_REF` | Project Settings → General → Project ID |
| `SUPABASE_DB_PASSWORD` | סיסמת מסד הנתונים של הפרויקט |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Project Settings → API (ל-keep-alive) |

אחר כך: Actions → **Supabase deploy** → Run workflow. הוא מריץ את הבדיקות, יוצר את הטבלאות ופורס את הפונקציה.

### 4. משתמשות
1. Authentication → Users → Add user / Invite — לכל מייל.
2. SQL Editor:
   ```sql
   insert into team_members (email, display_name) values
     ('nofar@example.com', 'נופר'),
     ('rinat@example.com', 'רינת');
   ```
   מחליפה: להוסיף שורה ולהזמין את המייל. סיום תפקיד: `update team_members set active = false where email = '...'`.

### 5. config.js
למלא את `SUPABASE_URL` ו-`SUPABASE_ANON_KEY` ולעשות push. (אפשר גם להחליף ב-CSP שב-`index.html` את `https://*.supabase.co` בכתובת המדויקת של הפרויקט.)

## Keep-alive
פרויקט Supabase חינמי מושהה אחרי שבוע בלי פעילות. ה-workflow **Supabase keep-alive** כותב שורה אחת (`keepalive_ping`) כל 3 ימים, ומפעיל את עצמו מחדש כדי ש-GitHub לא ישבית את התזמון אחרי 60 יום. אם בכל זאת הפרויקט הושהה: Dashboard → Resume project. בתוכנית בתשלום אפשר למחוק את ה-workflow.

## הגנות
- התחברות בקישור למייל בלבד, בלי הרשמה עצמית; רק מי שב-`team_members` (active) רואה את הלוג ושולחת.
- RLS: לדפדפן יש הרשאת קריאה בלבד ללוג. כתיבה רק דרך הפונקציה.
- CORS לפונקציה רק מהמקורות ב-`ALLOWED_ORIGINS`.
- עד 20 דרישות למשתמשת בשעה.
- שליחה שנכשלה ל-Trello נשמרת בלוג עם השגיאה, ואפשר לנסות שוב מהמסך.
