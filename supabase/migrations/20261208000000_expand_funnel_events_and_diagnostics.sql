-- Expand privacy-safe anonymous funnel telemetry allowlist and MetricKit diagnostic summaries (zero PII).

do $$
declare
  constraint_rec record;
begin
  for constraint_rec in
    select conname
    from pg_constraint
    where conrelid = 'public.funnel_events'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%event_name%'
  loop
    execute format('alter table public.funnel_events drop constraint if exists %I', constraint_rec.conname);
  end loop;
end $$;

alter table public.funnel_events
  add constraint funnel_events_event_name_check check (
    event_name in (
      'install',
      'first_capture',
      'first_export',
      'paywall_view',
      'trial_start',
      'paid',
      'onboarding_start',
      'onboarding_complete',
      'onboarding_skip',
      'permission_camera',
      'mode_used',
      'pro_gate_hit',
      'recipe_shared',
      'review_prompt_shown',
      'export_error',
      'native_diagnostic'
    )
  );

drop policy if exists "Allow anonymous funnel event insert" on public.funnel_events;
create policy "Allow anonymous funnel event insert"
  on public.funnel_events
  for insert
  to anon, authenticated
  with check (
    char_length(device_hash) between 8 and 128
    and event_name in (
      'install',
      'first_capture',
      'first_export',
      'paywall_view',
      'trial_start',
      'paid',
      'onboarding_start',
      'onboarding_complete',
      'onboarding_skip',
      'permission_camera',
      'mode_used',
      'pro_gate_hit',
      'recipe_shared',
      'review_prompt_shown',
      'export_error',
      'native_diagnostic'
    )
  );
