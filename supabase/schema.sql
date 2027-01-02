-- DreamChop accounts: everything the database needs. Paste it into Supabase > SQL Editor > Run.
-- Running it again is safe. Tested by src/cloud/schema.test.ts.
--
-- The key in the web app is public, so these rules are what keeps people out of each other's songs.

-- ---------- projects ----------
create table if not exists public.projects (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  data jsonb not null check (octet_length(data::text) <= 3000000),
  -- Goes up by one with every save, so two devices never overwrite each other unnoticed.
  rev integer not null default 1,
  -- Which save wrote this, so a save whose answer got lost isn't taken for another device's.
  save_id uuid not null,
  updated_at timestamptz not null default now()
);
create index if not exists projects_user on public.projects (user_id, updated_at desc);

alter table public.projects enable row level security;
revoke all on public.projects from anon, authenticated;
grant select, delete on public.projects to authenticated;
grant insert (id, name, data, rev, save_id) on public.projects to authenticated;
grant update (name, data, rev, save_id) on public.projects to authenticated;

-- ---------- limits (the free plan has 1 GB for everyone together) ----------
-- In a schema the API doesn't show.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function private.project_count() returns bigint
language sql stable security definer set search_path = ''
as $$ select count(*) from public.projects where user_id = (select auth.uid()) $$;

create or replace function private.bytes_used() returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum((metadata ->> 'size')::bigint), 0)::bigint from storage.objects
  where bucket_id = 'songs' and (storage.foldername(name))[1] = (select auth.uid())::text
$$;

revoke all on function private.project_count(), private.bytes_used() from public, anon;
grant execute on function private.project_count(), private.bytes_used() to authenticated;

-- ---------- who may do what: only your own ----------
drop policy if exists "own projects: read" on public.projects;
drop policy if exists "own projects: add" on public.projects;
drop policy if exists "own projects: change" on public.projects;
drop policy if exists "own projects: delete" on public.projects;
create policy "own projects: read" on public.projects for select to authenticated using (user_id = (select auth.uid()));
create policy "own projects: add" on public.projects for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.project_count()) < 50);
create policy "own projects: change" on public.projects for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own projects: delete" on public.projects for delete to authenticated using (user_id = (select auth.uid()));

create or replace function private.touch() returns trigger language plpgsql set search_path = ''
as $$ begin new.updated_at = now(); return new; end $$;
drop trigger if exists touch on public.projects;
create trigger touch before insert or update on public.projects for each row execute function private.touch();

-- ---------- audio: a private bucket, files are <user>/<project>/<hash> ----------
-- Files are never served as anything a browser would run or show.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('songs', 'songs', false, 26214400, array['application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "own songs: read" on storage.objects;
drop policy if exists "own songs: add" on storage.objects;
drop policy if exists "own songs: delete" on storage.objects;
create policy "own songs: read" on storage.objects for select to authenticated
  using (bucket_id = 'songs' and (storage.foldername(name))[1] = (select auth.uid())::text);
-- 100 MB per person. No rule for changing a file: a changed sound is a new file.
create policy "own songs: add" on storage.objects for insert to authenticated
  with check (bucket_id = 'songs' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.bytes_used()) < 104857600);
create policy "own songs: delete" on storage.objects for delete to authenticated
  using (bucket_id = 'songs' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------- delete my account ----------
-- The app deletes the files first (that has to go through the Storage API); projects go with the user.
create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not signed in'; end if;
  if exists (select 1 from storage.objects where bucket_id = 'songs' and (storage.foldername(name))[1] = me::text) then
    raise exception 'files left';
  end if;
  delete from auth.users where id = me;
end $$;
revoke all on function public.delete_account() from public, anon;
grant execute on function public.delete_account() to authenticated;
