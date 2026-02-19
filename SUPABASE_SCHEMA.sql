create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles(id) on delete cascade,
  book_title text not null,
  book_author text not null,
  total_chapters integer not null check (total_chapters > 0),
  visibility text not null check (visibility in ('public', 'private')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.session_members (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  member_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  unique (session_id, member_id)
);

create table if not exists public.progress_updates (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  member_id uuid not null references public.profiles(id) on delete cascade,
  chapters_completed integer not null check (chapters_completed >= 0),
  updated_at timestamptz not null default now(),
  unique (session_id, member_id)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  member_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(trim(body)) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.comment_reactions (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references public.comments(id) on delete cascade,
  member_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default now(),
  unique (comment_id, member_id, emoji)
);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.set_session_creator()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  new.created_by = auth.uid();
  return new;
end;
$$;

create or replace function public.set_session_member_id()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  new.member_id = auth.uid();
  return new;
end;
$$;

create or replace function public.is_session_member(check_session_id uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.session_members sm
    where sm.session_id = check_session_id
      and sm.member_id = auth.uid()
  );
$$;

grant execute on function public.is_session_member(uuid) to authenticated;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

drop trigger if exists trg_sessions_updated_at on public.sessions;
create trigger trg_sessions_updated_at
before update on public.sessions
for each row execute function public.set_updated_at();

drop trigger if exists trg_sessions_set_creator on public.sessions;
create trigger trg_sessions_set_creator
before insert on public.sessions
for each row execute function public.set_session_creator();

drop trigger if exists trg_comments_updated_at on public.comments;
create trigger trg_comments_updated_at
before update on public.comments
for each row execute function public.set_updated_at();

drop trigger if exists trg_session_members_set_member on public.session_members;
create trigger trg_session_members_set_member
before insert on public.session_members
for each row execute function public.set_session_member_id();

alter table public.profiles enable row level security;
alter table public.sessions enable row level security;
alter table public.session_members enable row level security;
alter table public.progress_updates enable row level security;
alter table public.comments enable row level security;
alter table public.comment_reactions enable row level security;

-- Profiles
drop policy if exists "profiles_select_auth" on public.profiles;
create policy "profiles_select_auth"
on public.profiles for select
using (auth.role() = 'authenticated');

drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self"
on public.profiles for insert
with check (auth.uid() = id);

drop policy if exists "profiles_update_self" on public.profiles;
create policy "profiles_update_self"
on public.profiles for update
using (auth.uid() = id)
with check (auth.uid() = id);

-- Sessions
drop policy if exists "sessions_select_visible" on public.sessions;
create policy "sessions_select_visible"
on public.sessions for select
using (
  visibility = 'public'
  or created_by = auth.uid()
  or public.is_session_member(id)
);

drop policy if exists "sessions_insert_self" on public.sessions;
create policy "sessions_insert_self"
on public.sessions for insert
to authenticated
with check (true);

drop policy if exists "sessions_update_creator" on public.sessions;
create policy "sessions_update_creator"
on public.sessions for update
using (created_by = auth.uid())
with check (created_by = auth.uid());

drop policy if exists "sessions_delete_creator" on public.sessions;
create policy "sessions_delete_creator"
on public.sessions for delete
using (created_by = auth.uid());

-- Session members
drop policy if exists "session_members_select_members" on public.session_members;
create policy "session_members_select_members"
on public.session_members for select
using (
  public.is_session_member(session_id)
  or exists (
    select 1
    from public.sessions s
    where s.id = session_members.session_id
      and s.visibility = 'public'
  )
);

drop policy if exists "session_members_insert_self" on public.session_members;
create policy "session_members_insert_self"
on public.session_members for insert
to authenticated
with check (
  exists (
    select 1
    from public.sessions s
    where s.id = session_members.session_id
      and (
        s.visibility = 'public'
        or s.created_by = auth.uid()
      )
  )
);

drop policy if exists "session_members_delete_self" on public.session_members;
create policy "session_members_delete_self"
on public.session_members for delete
using (member_id = auth.uid());

-- Progress
drop policy if exists "progress_select_session_members" on public.progress_updates;
create policy "progress_select_session_members"
on public.progress_updates for select
using (
  exists (
    select 1
    from public.session_members sm
    where sm.session_id = progress_updates.session_id
      and sm.member_id = auth.uid()
  )
);

drop policy if exists "progress_insert_self" on public.progress_updates;
create policy "progress_insert_self"
on public.progress_updates for insert
with check (
  member_id = auth.uid()
  and exists (
    select 1
    from public.session_members sm
    where sm.session_id = progress_updates.session_id
      and sm.member_id = auth.uid()
  )
);

drop policy if exists "progress_update_self" on public.progress_updates;
create policy "progress_update_self"
on public.progress_updates for update
using (member_id = auth.uid())
with check (member_id = auth.uid());

-- Comments
drop policy if exists "comments_select_session_members" on public.comments;
create policy "comments_select_session_members"
on public.comments for select
using (
  exists (
    select 1
    from public.session_members sm
    where sm.session_id = comments.session_id
      and sm.member_id = auth.uid()
  )
);

drop policy if exists "comments_insert_self" on public.comments;
create policy "comments_insert_self"
on public.comments for insert
with check (
  member_id = auth.uid()
  and exists (
    select 1
    from public.session_members sm
    where sm.session_id = comments.session_id
      and sm.member_id = auth.uid()
  )
);

drop policy if exists "comments_update_self" on public.comments;
create policy "comments_update_self"
on public.comments for update
using (member_id = auth.uid())
with check (member_id = auth.uid());

drop policy if exists "comments_delete_self" on public.comments;
create policy "comments_delete_self"
on public.comments for delete
using (member_id = auth.uid());

-- Reactions
drop policy if exists "reactions_select_session_members" on public.comment_reactions;
create policy "reactions_select_session_members"
on public.comment_reactions for select
using (
  exists (
    select 1
    from public.comments c
    join public.session_members sm on sm.session_id = c.session_id
    where c.id = comment_reactions.comment_id
      and sm.member_id = auth.uid()
  )
);

drop policy if exists "reactions_insert_self" on public.comment_reactions;
create policy "reactions_insert_self"
on public.comment_reactions for insert
with check (
  member_id = auth.uid()
  and exists (
    select 1
    from public.comments c
    join public.session_members sm on sm.session_id = c.session_id
    where c.id = comment_reactions.comment_id
      and sm.member_id = auth.uid()
  )
);

drop policy if exists "reactions_delete_self" on public.comment_reactions;
create policy "reactions_delete_self"
on public.comment_reactions for delete
using (member_id = auth.uid());
