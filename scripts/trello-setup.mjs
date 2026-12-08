// הקמה חד-פעמית של Trello: מוצא את הלוח, יוצר רשימת Backlog אם חסרה,
// ומדפיס את המזהים שצריך לשמור כ-Secrets ב-Supabase.
//
// הרצה (מהמחשב שלך, לא מכאן):
//   TRELLO_KEY=... TRELLO_TOKEN=... node scripts/trello-setup.mjs
//
// הטוקן לא מודפס ולא נשמר בשום קובץ.

const BOARD = process.env.TRELLO_BOARD ?? "sM8qknZc";
const LIST_NAME = process.env.TRELLO_LIST_NAME ?? "Backlog";
const { TRELLO_KEY, TRELLO_TOKEN } = process.env;

if (!TRELLO_KEY || !TRELLO_TOKEN) {
  console.error("חסרים TRELLO_KEY ו-TRELLO_TOKEN במשתני הסביבה");
  process.exit(1);
}

const auth = `key=${encodeURIComponent(TRELLO_KEY)}&token=${encodeURIComponent(TRELLO_TOKEN)}`;
async function trello(path, init) {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`https://api.trello.com/1${path}${sep}${auth}`, init);
  if (!res.ok) throw new Error(`Trello ${res.status}: ${await res.text()}`);
  return res.json();
}

const board = await trello(`/boards/${BOARD}?fields=name,url`);
console.log(`לוח: ${board.name}`);

const lists = await trello(`/boards/${board.id}/lists?fields=name,closed`);
let list = lists.find((l) => !l.closed && l.name.trim().toLowerCase() === LIST_NAME.toLowerCase());
if (list) {
  console.log(`הרשימה "${LIST_NAME}" כבר קיימת`);
} else {
  list = await trello(`/lists?name=${encodeURIComponent(LIST_NAME)}&idBoard=${board.id}&pos=top`, { method: "POST" });
  console.log(`נוצרה רשימה "${LIST_NAME}" בתחילת הלוח`);
}

const me = await trello("/members/me?fields=fullName,username");
const members = await trello(`/boards/${board.id}/members?fields=fullName`);
if (!members.some((m) => m.id === me.id)) {
  console.warn(`\n⚠️  המשתמש ${me.username} אינו חבר בלוח — הוסיפי אותו ללוח לפני השימוש.`);
}

console.log(`
שמרי ב-Supabase (הטוקן והמפתח מוזנים בנפרד, לא מודפסים כאן):

  supabase secrets set TRELLO_BOARD_ID=${board.id} TRELLO_LIST_ID=${list.id}
  supabase secrets set TRELLO_KEY=<המפתח> TRELLO_TOKEN=<הטוקן>
`);
