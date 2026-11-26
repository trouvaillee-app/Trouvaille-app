alter table public.recipes
  add column optics jsonb
    check (
      optics is null or (
        jsonb_typeof(optics) = 'object'
        and optics - array['leak', 'flare', 'patina'] = '{}'::jsonb
        and (not (optics ? 'leak') or coalesce(optics ->> 'leak' in ('apricot', 'red-edge', 'sea-glass'), false))
        and (not (optics ? 'flare') or coalesce(optics ->> 'flare' in ('halo', 'prism', 'starfall'), false))
        and (not (optics ? 'patina') or coalesce(optics ->> 'patina' in ('fine-dust', 'silver-trace', 'worn-print'), false))
      )
    );
