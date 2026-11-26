-- Expand tones, optical presets, and add optics_intensity & halation for Dual Preset & overhauled optics
alter table public.recipes
  drop constraint if exists recipes_tone_check,
  add constraint recipes_tone_check
    check (
      tone is null or tone in (
        'blue-hour', 'late-sun', 'white-light', 'soft-rain',
        'rose-dusk', 'smoke', 'neon-mist', 'amber-veil',
        'velvet-plum', 'warm-ochre'
      )
    );

alter table public.recipes
  drop constraint if exists recipes_optics_check,
  add constraint recipes_optics_check
    check (
      optics is null or (
        jsonb_typeof(optics) = 'object'
        and optics - array['leak', 'flare', 'patina'] = '{}'::jsonb
        and (not (optics ? 'leak') or coalesce(optics ->> 'leak' in ('apricot', 'red-edge', 'sea-glass', 'sunbeam', 'crimson-band', 'teal-burn', 'sprocket-burn'), false))
        and (not (optics ? 'flare') or coalesce(optics ->> 'flare' in ('halo', 'prism', 'starfall', 'anamorphic', 'chroma-shift', 'night-streak'), false))
        and (not (optics ? 'patina') or coalesce(optics ->> 'patina' in ('fine-dust', 'silver-trace', 'worn-print', 'soft-bloom', 'vignette-burn'), false))
      )
    );

alter table public.recipes
  add column if not exists optics_intensity integer
    check (optics_intensity is null or optics_intensity between 0 and 100);

alter table public.recipes
  add column if not exists halation integer
    check (halation is null or halation between 0 and 100);
