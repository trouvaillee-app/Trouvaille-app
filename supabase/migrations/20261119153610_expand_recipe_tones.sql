alter table public.recipes
  drop constraint if exists recipes_tone_check,
  add constraint recipes_tone_check
    check (tone in ('blue-hour', 'late-sun', 'white-light', 'soft-rain', 'rose-dusk', 'smoke'));
