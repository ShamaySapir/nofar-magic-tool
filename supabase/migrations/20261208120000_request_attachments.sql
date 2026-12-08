-- קבצים וקישורים מצורפים לדרישות. הקבצים עצמם נשמרים רק ככרטיס מצורף ב-Trello;
-- בלוג נשמרים השמות והקישורים בלבד.
alter table public.requests
  add column if not exists attachment_names text[] not null default '{}',
  add column if not exists links text[] not null default '{}';
