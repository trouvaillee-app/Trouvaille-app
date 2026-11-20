-- Trouvaille v1 Database Schema
-- Lightweight metadata only: ~200B JSON recipes & remix lineage. Zero user photos stored in Supabase.

create extension if not exists "pgcrypto";

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  handle text not null unique,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  constraint handle_format check (handle ~ '^[a-z0-9._]{2,24}$')
);

create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  author_id uuid not null references public.profiles (id) on delete cascade,
  parent_recipe_id uuid references public.recipes (id) on delete set null,
  allow_remix boolean not null default true,
  stock text not null,
  light integer not null check (light between 0 and 100),
  color integer not null check (color between 0 and 100),
  grain integer not null check (grain between 0 and 100),
  fade integer not null check (fade between 0 and 100),
  date_stamp boolean not null default false,
  engine_version integer not null default 1,
  remix_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists recipes_slug_idx on public.recipes (slug);
create index if not exists recipes_author_idx on public.recipes (author_id);

alter table public.profiles enable row level security;
alter table public.recipes enable row level security;

-- Public read access for shared recipe attribution and lineage
create policy "Public read profiles"
  on public.profiles for select
  using (true);

create policy "Users insert own profile"
  on public.profiles for insert
  with check (auth.uid() = id);

create policy "Users update own profile"
  on public.profiles for update
  using (auth.uid() = id);

create policy "Public read recipes"
  on public.recipes for select
  using (true);

create policy "Authenticated create own recipes"
  on public.recipes for insert
  with check (auth.uid() = author_id);

create policy "Authenticated delete own recipes"
  on public.recipes for delete
  using (auth.uid() = author_id);

-- Enforce allow_remix on parent and increment remix_count atomically
create or replace function public.handle_recipe_remix_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent_allow boolean;
begin
  if new.parent_recipe_id is not null then
    select allow_remix into v_parent_allow
    from public.recipes
    where id = new.parent_recipe_id;

    if v_parent_allow is false then
      raise exception 'Parent recipe does not allow remixes';
    end if;

    update public.recipes
    set remix_count = remix_count + 1
    where id = new.parent_recipe_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_recipe_remix_insert on public.recipes;
create trigger trg_recipe_remix_insert
  before insert on public.recipes
  for each row
  execute function public.handle_recipe_remix_insert();

-- Apple Guideline 5.1.1(v) compliant self-service account deletion
create or replace function public.delete_user_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  delete from public.recipes where author_id = v_user_id;
  delete from public.profiles where id = v_user_id;
  delete from auth.users where id = v_user_id;
end;
$$;
