-- RoamSplit Supabase Schema (Hardened RLS + Realtime + Invite-Code Join + Storage)

create extension if not exists "pgcrypto";

-- 1. Profiles table linked to Supabase Auth (supports Google Sign-In metadata)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Traveler',
  avatar_url text,
  avatar_emoji text not null default '🧭',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- 2. Realtime trip snapshots (powers cross-device sync & invite-code joining)
create table if not exists public.trip_snapshots (
  id text primary key,
  invite_code text unique not null,
  name text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_trip_snapshots_invite_code
  on public.trip_snapshots (invite_code);

create index if not exists idx_trip_snapshots_owner_id
  on public.trip_snapshots (owner_id);

-- 3. Explicit trip memberships so only invited crew members can read/edit a trip
create table if not exists public.trip_memberships (
  trip_id text not null references public.trip_snapshots(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);

create index if not exists idx_trip_memberships_user_id
  on public.trip_memberships (user_id);

alter table public.trip_snapshots enable row level security;
alter table public.trip_memberships enable row level security;

-- Auto-enroll the owner into trip_memberships whenever a trip is inserted
create or replace function public.handle_new_trip_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.trip_memberships (trip_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (trip_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists trg_trip_owner_membership on public.trip_snapshots;
create trigger trg_trip_owner_membership
  after insert on public.trip_snapshots
  for each row execute function public.handle_new_trip_membership();

revoke all on function public.handle_new_trip_membership() from public, anon, authenticated;

-- Profiles RLS: view self + crewmates on shared trips; write own profile only
drop policy if exists "Users can view profiles" on public.profiles;
drop policy if exists "Users can view own and crew profiles" on public.profiles;
create policy "Users can view own profile"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can insert own profile"
  on public.profiles for insert
  to authenticated
  with check ((select auth.uid()) = id);

create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Trip memberships RLS (non-recursive: each user reads their own membership rows)
drop policy if exists "Members can view trip memberships" on public.trip_memberships;
create policy "Users can view own trip memberships"
  on public.trip_memberships for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Users can leave trips"
  on public.trip_memberships for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- Trip snapshots RLS: scoped strictly to owner or enrolled members
drop policy if exists "Authenticated users can read trips" on public.trip_snapshots;
create policy "Members can read their trips"
  on public.trip_snapshots for select
  to authenticated
  using (
    owner_id = (select auth.uid())
    or exists (
      select 1 from public.trip_memberships tm
      where tm.trip_id = trip_snapshots.id
        and tm.user_id = (select auth.uid())
    )
  );

drop policy if exists "Authenticated users can create or update trips" on public.trip_snapshots;
create policy "Authenticated users can create own trips"
  on public.trip_snapshots for insert
  to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists "Authenticated users can update shared trips" on public.trip_snapshots;
create policy "Members can update their trips"
  on public.trip_snapshots for update
  to authenticated
  using (
    owner_id = (select auth.uid())
    or exists (
      select 1 from public.trip_memberships tm
      where tm.trip_id = trip_snapshots.id
        and tm.user_id = (select auth.uid())
    )
  )
  with check (
    owner_id = (select auth.uid())
    or exists (
      select 1 from public.trip_memberships tm
      where tm.trip_id = trip_snapshots.id
        and tm.user_id = (select auth.uid())
    )
  );

create policy "Owners can delete trips"
  on public.trip_snapshots for delete
  to authenticated
  using (owner_id = (select auth.uid()));

-- Invite-code join RPC (validates auth.uid() and enrolls caller into the trip)
create or replace function public.join_trip_by_invite_code(p_invite_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_trip record;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select id, payload into v_trip
  from public.trip_snapshots
  where invite_code = upper(trim(p_invite_code))
  limit 1;

  if v_trip.id is null then
    return null;
  end if;

  insert into public.trip_memberships (trip_id, user_id, role)
  values (v_trip.id, v_uid, 'member')
  on conflict (trip_id, user_id) do nothing;

  return v_trip.payload;
end;
$$;

revoke all on function public.join_trip_by_invite_code(text) from public, anon;
grant execute on function public.join_trip_by_invite_code(text) to authenticated;

-- 4. Enable Realtime on trip_snapshots so friends see bills & itinerary changes instantly
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'trip_snapshots'
  ) then
    alter publication supabase_realtime add table public.trip_snapshots;
  end if;
end $$;

-- 5. Storage buckets for bill photos & trip plan documents (user-folder scoped)
insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('trip-docs', 'trip-docs', false)
on conflict (id) do nothing;

drop policy if exists "Authenticated users can upload receipts" on storage.objects;
drop policy if exists "Users can upload own receipts and docs" on storage.objects;
drop policy if exists "Trip members can upload receipts and docs" on storage.objects;
create policy "Trip members can upload receipts and docs"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id in ('receipts', 'trip-docs')
    and (
      (storage.foldername(storage.objects.name))[1] = (select auth.uid())::text
      or exists (
        select 1 from public.trip_snapshots ts
        where ts.id = (storage.foldername(storage.objects.name))[1]
          and (
            ts.owner_id = (select auth.uid())
            or exists (
              select 1 from public.trip_memberships tm
              where tm.trip_id = ts.id
                and tm.user_id = (select auth.uid())
            )
          )
      )
    )
  );

drop policy if exists "Authenticated users can view receipts" on storage.objects;
drop policy if exists "Users can view own receipts and docs" on storage.objects;
drop policy if exists "Trip members can view receipts and docs" on storage.objects;
create policy "Trip members can view receipts and docs"
  on storage.objects for select
  to authenticated
  using (
    bucket_id in ('receipts', 'trip-docs')
    and (
      (storage.foldername(storage.objects.name))[1] = (select auth.uid())::text
      or exists (
        select 1 from public.trip_snapshots ts
        where ts.id = (storage.foldername(storage.objects.name))[1]
          and (
            ts.owner_id = (select auth.uid())
            or exists (
              select 1 from public.trip_memberships tm
              where tm.trip_id = ts.id
                and tm.user_id = (select auth.uid())
            )
          )
      )
    )
  );

drop policy if exists "Users can update own receipts and docs" on storage.objects;
drop policy if exists "Trip members can update receipts and docs" on storage.objects;
create policy "Trip members can update receipts and docs"
  on storage.objects for update
  to authenticated
  using (
    bucket_id in ('receipts', 'trip-docs')
    and (
      (storage.foldername(storage.objects.name))[1] = (select auth.uid())::text
      or exists (
        select 1 from public.trip_snapshots ts
        where ts.id = (storage.foldername(storage.objects.name))[1]
          and (
            ts.owner_id = (select auth.uid())
            or exists (
              select 1 from public.trip_memberships tm
              where tm.trip_id = ts.id
                and tm.user_id = (select auth.uid())
            )
          )
      )
    )
  )
  with check (
    bucket_id in ('receipts', 'trip-docs')
    and (
      (storage.foldername(storage.objects.name))[1] = (select auth.uid())::text
      or exists (
        select 1 from public.trip_snapshots ts
        where ts.id = (storage.foldername(storage.objects.name))[1]
          and (
            ts.owner_id = (select auth.uid())
            or exists (
              select 1 from public.trip_memberships tm
              where tm.trip_id = ts.id
                and tm.user_id = (select auth.uid())
            )
          )
      )
    )
  );

drop policy if exists "Users can delete own receipts and docs" on storage.objects;
drop policy if exists "Trip members can delete receipts and docs" on storage.objects;
create policy "Trip members can delete receipts and docs"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id in ('receipts', 'trip-docs')
    and (
      (storage.foldername(storage.objects.name))[1] = (select auth.uid())::text
      or exists (
        select 1 from public.trip_snapshots ts
        where ts.id = (storage.foldername(storage.objects.name))[1]
          and (
            ts.owner_id = (select auth.uid())
            or exists (
              select 1 from public.trip_memberships tm
              where tm.trip_id = ts.id
                and tm.user_id = (select auth.uid())
            )
          )
      )
    )
  );


-- Public avatars bucket for user profile pictures (writes scoped to own user folder)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic']
)
on conflict (id) do update
set public = true,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic'];

drop policy if exists "avatars_public_read" on storage.objects;
create policy "avatars_public_read"
  on storage.objects for select
  using (bucket_id = 'avatars');

drop policy if exists "avatars_owner_insert" on storage.objects;
create policy "avatars_owner_insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "avatars_owner_update" on storage.objects;
create policy "avatars_owner_update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "avatars_owner_delete" on storage.objects;
create policy "avatars_owner_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );


-- 6. Automatic split email notifications (Postgres trigger + pg_net -> notify-expense-split Edge Function)
create extension if not exists pg_net;

create table if not exists public.expense_email_notifications (
  trip_id text not null references public.trip_snapshots(id) on delete cascade,
  expense_id text not null,
  member_id text not null,
  recipient_email text not null,
  role text not null check (role in ('creator', 'participant')),
  sent_at timestamptz not null default now(),
  primary key (trip_id, expense_id, member_id)
);

alter table public.expense_email_notifications enable row level security;

create or replace function public.verify_notify_webhook_secret(p_secret text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expected text;
begin
  if p_secret is null or length(p_secret) = 0 then
    return false;
  end if;

  select decrypted_secret into v_expected
  from vault.decrypted_secrets
  where name = 'notify_webhook_secret'
  limit 1;

  if v_expected is null then
    return false;
  end if;

  return p_secret = v_expected;
end;
$$;

revoke all on function public.verify_notify_webhook_secret(text) from public, anon, authenticated;
grant execute on function public.verify_notify_webhook_secret(text) to service_role;

create or replace function public.notify_on_expense_split_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_expenses jsonb := coalesce(new.payload->'expenses', '[]'::jsonb);
  v_old_expenses jsonb := case when tg_op = 'UPDATE' then coalesce(old.payload->'expenses', '[]'::jsonb) else '[]'::jsonb end;
  v_exp jsonb;
  v_old_exp jsonb;
  v_exp_id text;
  v_new_members jsonb;
  v_old_members jsonb;
  v_added_members jsonb;
  v_events jsonb := '[]'::jsonb;
  v_secret text;
begin
  if jsonb_typeof(v_new_expenses) <> 'array' or jsonb_array_length(v_new_expenses) = 0 then
    return new;
  end if;

  if tg_op = 'UPDATE' and v_new_expenses = v_old_expenses then
    return new;
  end if;

  for v_exp in select * from jsonb_array_elements(v_new_expenses)
  loop
    v_exp_id := v_exp->>'id';
    if v_exp_id is null or length(v_exp_id) = 0 then
      continue;
    end if;

    v_old_exp := null;
    if jsonb_typeof(v_old_expenses) = 'array' then
      select elem into v_old_exp
      from jsonb_array_elements(v_old_expenses) elem
      where elem->>'id' = v_exp_id
      limit 1;
    end if;

    if v_old_exp is null then
      v_events := v_events || jsonb_build_array(
        jsonb_build_object(
          'expenseId', v_exp_id,
          'isNewExpense', true,
          'addedMemberIds', '[]'::jsonb
        )
      );
    else
      select coalesce(jsonb_agg(distinct mid), '[]'::jsonb)
      into v_new_members
      from (
        select jsonb_array_elements_text(coalesce(v_exp->'splitBetweenIds', '[]'::jsonb)) as mid
        union
        select jsonb_object_keys(coalesce(v_exp->'customShares', '{}'::jsonb)) as mid
      ) nm;

      select coalesce(jsonb_agg(distinct mid), '[]'::jsonb)
      into v_old_members
      from (
        select jsonb_array_elements_text(coalesce(v_old_exp->'splitBetweenIds', '[]'::jsonb)) as mid
        union
        select jsonb_object_keys(coalesce(v_old_exp->'customShares', '{}'::jsonb)) as mid
      ) om;

      select coalesce(jsonb_agg(m), '[]'::jsonb)
      into v_added_members
      from jsonb_array_elements_text(v_new_members) m
      where not (v_old_members ? m);

      if jsonb_array_length(v_added_members) > 0 then
        v_events := v_events || jsonb_build_array(
          jsonb_build_object(
            'expenseId', v_exp_id,
            'isNewExpense', false,
            'addedMemberIds', v_added_members
          )
        );
      end if;
    end if;
  end loop;

  if jsonb_array_length(v_events) > 0 then
    select decrypted_secret into v_secret
    from vault.decrypted_secrets
    where name = 'notify_webhook_secret'
    limit 1;

    if v_secret is not null then
      begin
        perform net.http_post(
          url := 'https://zrgwcqmrzncmkmayvxzp.supabase.co/functions/v1/notify-expense-split',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-webhook-secret', v_secret
          ),
          body := jsonb_build_object(
            'tripId', new.id,
            'actorUserId', auth.uid(),
            'events', v_events
          ),
          timeout_milliseconds := 20000
        );
      exception when others then
        null;
      end;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.notify_on_expense_split_change() from public, anon, authenticated;

drop trigger if exists trg_notify_on_expense_split_change on public.trip_snapshots;
create trigger trg_notify_on_expense_split_change
  after insert or update on public.trip_snapshots
  for each row execute function public.notify_on_expense_split_change();


-- 7. Place photo cache for Google Places API (New) lookups (service_role only via place-photo Edge Function)
create table if not exists public.place_photo_cache (
  cache_key text primary key,
  query text not null,
  photo_url text,
  place_name text,
  source text not null default 'google_places',
  updated_at timestamptz not null default now()
);

alter table public.place_photo_cache enable row level security;
