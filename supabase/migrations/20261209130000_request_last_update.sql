-- מועד העדכון האחרון בדרישה, לסימון "עדכון חדש" באתר.
alter table public.requests add column if not exists last_update_at timestamptz;
-- דרישות שכבר יש להן עדכונים
update public.requests r set last_update_at = u.last
from (select request_id, max(created_at) as last from public.request_updates group by request_id) u
where r.id = u.request_id and r.last_update_at is null;
