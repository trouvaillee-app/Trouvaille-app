-- Monetization policy remote switch (Stage 1 Open Option B + Guest 3/day -> Stage 2 Model 4 Metered)
-- and privacy-safe anonymous append-only funnel telemetry table (zero PII).

insert into public.app_config (key, value) values (
  'monetization_policy',
  jsonb_build_object(
    'mode', 'open',
    'export_quota_enabled', false,
    'guest_daily_free_exports', 3,
    'initial_free_exports', 5,
    'monthly_free_exports', 2,
    'founding_free_exports', 20,
    'founding_max_build', 45
  )
)
on conflict (key) do nothing;

create table if not exists public.funnel_events (
  id bigint generated always as identity primary key,
  device_hash text not null check (char_length(device_hash) between 8 and 128),
  event_name text not null check (
    event_name in ('install', 'first_capture', 'first_export', 'paywall_view', 'trial_start', 'paid')
  ),
  meta jsonb not null default '{}'::jsonb check (octet_length(meta::text) <= 2048),
  created_at timestamptz not null default now()
);

create index if not exists funnel_events_event_created_idx
  on public.funnel_events (event_name, created_at desc);

create index if not exists funnel_events_device_event_idx
  on public.funnel_events (device_hash, event_name);

alter table public.funnel_events enable row level security;

drop policy if exists "Allow anonymous funnel event insert" on public.funnel_events;
create policy "Allow anonymous funnel event insert"
  on public.funnel_events
  for insert
  to anon, authenticated
  with check (
    char_length(device_hash) between 8 and 128
    and event_name in ('install', 'first_capture', 'first_export', 'paywall_view', 'trial_start', 'paid')
  );

-- Explicit append-only grants: anon/authenticated can insert events (with Prefer: return=minimal)
-- but cannot read, update, or delete any rows.
revoke all on public.funnel_events from public, anon, authenticated;
grant insert (device_hash, event_name, meta) on public.funnel_events to anon, authenticated;
