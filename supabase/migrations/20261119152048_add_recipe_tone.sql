alter table public.recipes
  add column tone text
    check (tone in ('blue-hour', 'late-sun', 'white-light'));
