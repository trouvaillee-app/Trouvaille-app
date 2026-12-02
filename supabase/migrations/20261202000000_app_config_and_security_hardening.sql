-- Public app configuration (Layer-1 client sync & Layer-2 keep-alive target)
-- plus security hardening for SECURITY DEFINER functions and retired anon recipe access.

create table if not exists public.app_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

insert into public.app_config (key, value) values
  ('schema_version', '1'::jsonb),
  ('featured_stock', '"aster-400"'::jsonb),
  ('min_recommended_version', '"1.7.0"'::jsonb)
on conflict (key) do nothing;

alter table public.app_config enable row level security;

drop policy if exists "Allow public read app_config" on public.app_config;
create policy "Allow public read app_config"
  on public.app_config
  for select
  to anon, authenticated
  using (true);

revoke all on public.app_config from public, anon, authenticated;
grant select on public.app_config to anon, authenticated;

-- Security hardening: restrict SECURITY DEFINER execution and retired anon table access.
revoke execute on function public.delete_user_account() from public, anon;
grant execute on function public.delete_user_account() to authenticated;

revoke execute on function public.handle_recipe_remix_insert() from public, anon, authenticated;

revoke all on public.recipes from anon;
