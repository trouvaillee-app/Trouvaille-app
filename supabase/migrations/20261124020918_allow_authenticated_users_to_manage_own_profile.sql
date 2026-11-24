-- The mobile app reads and creates the signed-in account's profile after authentication.
drop policy if exists "Public read profiles" on public.profiles;

create policy "Users read own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

alter policy "Users insert own profile" on public.profiles
  to authenticated
  with check ((select auth.uid()) = id);

alter policy "Users update own profile" on public.profiles
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

revoke truncate, references, trigger on public.profiles from anon, authenticated;
grant select (id, handle, display_name), insert (id, handle, display_name), update (handle)
  on public.profiles to authenticated;
