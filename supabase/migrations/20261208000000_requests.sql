-- מסך דרישות: חברות צוות, לוג דרישות, keep-alive

-- ── חברות צוות מורשות ────────────────────────────────────────────────────
-- רק מי שמופיעה כאן (active) יכולה לשלוח דרישות ולראות את הלוג.
-- כשמתחלפת מחליפה: מוסיפים שורה כאן ומזמינים את המייל ב-Authentication → Users.
create table if not exists public.team_members (
  email        text primary key check (email = lower(email)),
  display_name text not null,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create or replace function public.is_team_member()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from team_members
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
      and active
  );
$$;
revoke all on function public.is_team_member() from public;
grant execute on function public.is_team_member() to authenticated;

alter table public.team_members enable row level security;
drop policy if exists "team members read team" on public.team_members;
create policy "team members read team" on public.team_members
  for select to authenticated using (public.is_team_member());

-- ── לוג דרישות ──────────────────────────────────────────────────────────
create table if not exists public.requests (
  id                 bigint generated always as identity primary key,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid not null references auth.users (id),
  requester_name     text not null,
  title              text not null check (char_length(title) between 1 and 200),
  description        text not null default '' check (char_length(description) <= 5000),
  priority           text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  due_date           date,
  assignee_trello_id text,
  assignee_name      text,
  status             text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  trello_card_id     text,
  trello_card_url    text,
  error              text
);
create index if not exists requests_created_by_created_at on public.requests (created_by, created_at desc);
create index if not exists requests_created_at on public.requests (created_at desc);

-- קריאה בלבד לחברות הצוות. כתיבה רק דרך ה-Edge Function (service role).
alter table public.requests enable row level security;
drop policy if exists "team members read requests" on public.requests;
create policy "team members read requests" on public.requests
  for select to authenticated using (public.is_team_member());

-- הרשאות מפורשות, כדי שהכל יעבוד גם כשהאפשרות
-- "Grant API access to new tables automatically" כבויה בפרויקט.
revoke all on public.requests, public.team_members from anon, authenticated;
grant select on public.requests, public.team_members to authenticated;

-- ── keep-alive לפרויקט חינמי ────────────────────────────────────────────
create table if not exists public.keepalive (
  id        int primary key default 1 check (id = 1),
  last_ping timestamptz
);
alter table public.keepalive enable row level security;
revoke all on public.keepalive from anon, authenticated;

create or replace function public.keepalive_ping()
returns timestamptz
language sql security definer set search_path = public as $$
  insert into keepalive (id, last_ping) values (1, now())
  on conflict (id) do update set last_ping = excluded.last_ping
  returning last_ping;
$$;
revoke all on function public.keepalive_ping() from public;
grant execute on function public.keepalive_ping() to anon;
