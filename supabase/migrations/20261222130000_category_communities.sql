-- מוסיף את התחום "קהילות" לערכים המותרים.
alter table public.requests drop constraint if exists requests_category_check;
alter table public.requests
  add constraint requests_category_check
  check (category is null or category in ('authorities', 'programs', 'gantt', 'systems', 'communities'));
