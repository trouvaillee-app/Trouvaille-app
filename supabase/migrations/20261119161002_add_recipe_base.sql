alter table public.recipes
  add column base text check (base in ('original'));
