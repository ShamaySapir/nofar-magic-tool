-- סטטוס טיפול והיסטוריית עדכונים לכל דרישה.
-- כתיבה רק דרך ה-Edge Function (service role); הקריאה פתוחה לחברות הצוות.

-- מי רשאית לעדכן סטטוס וליצור עדכונים (הצוות שמטפל בדרישות). ברירת מחדל: לא.
alter table public.team_members
  add column if not exists can_update boolean not null default false;

-- סטטוס הטיפול הנוכחי, בנפרד מ"סטטוס השליחה" (status) ל-Trello.
alter table public.requests
  add column if not exists work_status text not null default 'new'
  check (work_status in ('new', 'in_progress', 'blocked', 'waiting', 'done'));

create table if not exists public.request_updates (
  id          bigint generated always as identity primary key,
  request_id  bigint not null references public.requests (id) on delete cascade,
  created_at  timestamptz not null default now(),
  created_by  uuid not null references auth.users (id),
  author_name text not null,
  status      text check (status in ('new', 'in_progress', 'blocked', 'waiting', 'done')),
  message     text not null default '' check (char_length(message) <= 2000),
  link        text check (link is null or char_length(link) <= 500)
);
create index if not exists request_updates_request on public.request_updates (request_id, created_at);

alter table public.request_updates enable row level security;
drop policy if exists "team members read updates" on public.request_updates;
create policy "team members read updates" on public.request_updates
  for select to authenticated using (public.is_team_member());

revoke all on public.request_updates from anon, authenticated;
grant select on public.request_updates to authenticated;
