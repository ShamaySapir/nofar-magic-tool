-- תחום הדרישה (דרופדאון חובה בטופס): רשויות, תוכניות, גאנט, מערכות.
-- דרישות ישנות נשארות בלי תחום (NULL) עד שעורכים אותן.
alter table public.requests add column if not exists category text;
alter table public.requests drop constraint if exists requests_category_check;
alter table public.requests add constraint requests_category_check
  check (category is null or category in ('authorities', 'programs', 'gantt', 'systems'));
