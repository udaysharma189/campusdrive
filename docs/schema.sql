-- CampusDrive reference schema for Supabase Postgres.
-- Review and adapt before using in a real project. The local practice demo does not connect to this schema.

create extension if not exists pgcrypto;

create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 80),
  invite_code_hash text not null unique,
  quota_bytes bigint not null default 15000000 check (quota_bytes = 15000000),
  created_at timestamptz not null default now()
);

create table if not exists public.tenant_members (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index if not exists tenant_members_user_idx on public.tenant_members(user_id, tenant_id);

create table if not exists public.files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 180),
  name_key text generated always as (lower(name)) stored,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name_key),
  unique (id, tenant_id)
);

create table if not exists public.file_versions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  file_id uuid not null,
  version_no integer not null check (version_no > 0),
  object_path text not null unique,
  size_bytes bigint not null check (size_bytes > 0),
  content_type text not null check (content_type in (
    'application/pdf', 'image/png', 'image/jpeg',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  )),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (file_id, tenant_id) references public.files(id, tenant_id) on delete cascade,
  unique (file_id, version_no)
);

create index if not exists file_versions_tenant_idx on public.file_versions(tenant_id, created_at desc);

create table if not exists public.share_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  file_id uuid not null,
  token_hash text not null unique,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  foreign key (file_id, tenant_id) references public.files(id, tenant_id) on delete cascade,
  check (expires_at > created_at and expires_at <= created_at + interval '10 minutes')
);
create index if not exists share_links_tenant_created_idx on public.share_links(tenant_id, created_at desc);

create table if not exists public.activity_events (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  action text not null check (action in ('upload','download','share','restore','delete','invite','join')),
  file_id uuid,
  file_name text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists activity_tenant_time_idx on public.activity_events(tenant_id, created_at desc);

create or replace function public.user_is_tenant_member(p_tenant_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = public, extensions, pg_temp
as $$
  select exists (
    select 1 from public.tenant_members m
    where m.tenant_id = p_tenant_id and m.user_id = p_user_id
  );
$$;

create or replace function public.is_tenant_member(p_tenant_id uuid)
returns boolean
language sql stable security definer
set search_path = public, extensions, pg_temp
as $$ select public.user_is_tenant_member(p_tenant_id, auth.uid()); $$;

create or replace function public.create_workspace(p_name text)
returns table (tenant_id uuid, invite_code text)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_code text := upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 8));
  v_tenant uuid;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  if char_length(trim(p_name)) not between 2 and 80 then raise exception 'INVALID_WORKSPACE_NAME'; end if;
  insert into public.tenants(name, invite_code_hash)
  values (trim(p_name), encode(digest(v_code, 'sha256'), 'hex')) returning id into v_tenant;
  insert into public.tenant_members(tenant_id, user_id, role) values (v_tenant, v_user, 'owner');
  insert into public.activity_events(tenant_id, user_id, action, details)
  values (v_tenant, v_user, 'invite', jsonb_build_object('event', 'workspace_created'));
  return query select v_tenant, v_code;
end;
$$;

create or replace function public.redeem_workspace_invite(p_code text)
returns table (tenant_id uuid, tenant_name text, role text)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_tenant public.tenants%rowtype;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into v_tenant from public.tenants
  where invite_code_hash = encode(digest(upper(trim(p_code)), 'sha256'), 'hex');
  if not found then raise exception 'INVITE_NOT_FOUND'; end if;
  insert into public.tenant_members(tenant_id, user_id, role)
  values (v_tenant.id, v_user, 'member') on conflict (tenant_id, user_id) do nothing;
  insert into public.activity_events(tenant_id, user_id, action, details)
  values (v_tenant.id, v_user, 'join', '{}'::jsonb);
  return query select v_tenant.id, v_tenant.name, 'member'::text;
end;
$$;

create or replace function public.tenant_usage(p_tenant_id uuid)
returns table (used_bytes bigint, quota_bytes bigint, remaining_bytes bigint)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
declare v_quota bigint; v_used bigint;
begin
  if not public.is_tenant_member(p_tenant_id) then raise exception 'TENANT_ACCESS_DENIED'; end if;
  select t.quota_bytes into v_quota from public.tenants t where t.id = p_tenant_id;
  select coalesce(sum(v.size_bytes), 0) into v_used from public.file_versions v where v.tenant_id = p_tenant_id;
  return query select v_used, v_quota, greatest(0, v_quota - v_used);
end;
$$;

-- Called only by an authenticated Edge Function after it validates the user's JWT
-- and uploads the bytes to the private bucket. The tenant row lock serializes
-- quota checks so concurrent uploads cannot overfill a tenant.
create or replace function public.commit_file_version(
  p_tenant_id uuid, p_user_id uuid, p_file_name text,
  p_object_path text, p_size_bytes bigint, p_content_type text
)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_quota bigint;
  v_used bigint;
  v_count integer;
  v_oldest_bytes bigint := 0;
  v_oldest_path text := null;
  v_projected bigint;
  v_file_id uuid;
  v_version_id uuid;
  v_version_no integer;
begin
  if p_user_id is null or not public.user_is_tenant_member(p_tenant_id, p_user_id) then
    raise exception 'TENANT_ACCESS_DENIED';
  end if;
  if p_size_bytes < 1 or p_content_type not in (
    'application/pdf','image/png','image/jpeg',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) or lower(p_file_name) !~ '\.(pdf|png|jpe?g|docx)$' then
    raise exception 'FILE_TYPE_OR_SIZE_REJECTED';
  end if;
  if split_part(p_object_path, '/', 1) <> p_tenant_id::text then
    raise exception 'OBJECT_PATH_TENANT_MISMATCH';
  end if;

  select quota_bytes into v_quota from public.tenants where id = p_tenant_id for update;
  if not found then raise exception 'TENANT_NOT_FOUND'; end if;

  select id into v_file_id from public.files
  where tenant_id = p_tenant_id and name_key = lower(trim(p_file_name)) for update;
  if v_file_id is null then
    insert into public.files(tenant_id, name, created_by)
    values (p_tenant_id, trim(p_file_name), p_user_id) returning id into v_file_id;
  end if;

  select count(*)::integer into v_count from public.file_versions where file_id = v_file_id;
  select coalesce(sum(size_bytes), 0) into v_used from public.file_versions where tenant_id = p_tenant_id;
  if v_count >= 3 then
    select size_bytes, object_path into v_oldest_bytes, v_oldest_path
    from public.file_versions where file_id = v_file_id order by version_no asc limit 1;
  end if;
  v_projected := v_used + p_size_bytes - v_oldest_bytes;
  if v_projected > v_quota then
    raise exception 'QUOTA_EXCEEDED: used %, upload %, pruning %, limit % bytes', v_used, p_size_bytes, v_oldest_bytes, v_quota;
  end if;

  select coalesce(max(version_no), 0) + 1 into v_version_no from public.file_versions where file_id = v_file_id;
  insert into public.file_versions(tenant_id, file_id, version_no, object_path, size_bytes, content_type, created_by)
  values (p_tenant_id, v_file_id, v_version_no, p_object_path, p_size_bytes, p_content_type, p_user_id)
  returning id into v_version_id;
  update public.files set updated_at = now() where id = v_file_id;

  if v_oldest_path is not null then
    delete from public.file_versions where file_id = v_file_id and object_path = v_oldest_path;
  end if;
  insert into public.activity_events(tenant_id, user_id, action, file_id, file_name, details)
  values (p_tenant_id, p_user_id, 'upload', v_file_id, p_file_name,
    jsonb_build_object('version_no', v_version_no, 'size_bytes', p_size_bytes));

  return jsonb_build_object(
    'file_id', v_file_id, 'version_id', v_version_id, 'version_no', v_version_no,
    'deleted_object_paths', case when v_oldest_path is null then '[]'::jsonb else jsonb_build_array(v_oldest_path) end,
    'used_bytes', v_projected, 'quota_bytes', v_quota
  );
end;
$$;

alter table public.tenants enable row level security;
alter table public.tenant_members enable row level security;
alter table public.files enable row level security;
alter table public.file_versions enable row level security;
alter table public.share_links enable row level security;
alter table public.activity_events enable row level security;

drop policy if exists tenant_read_for_members on public.tenants;
create policy tenant_read_for_members on public.tenants
  for select to authenticated using (public.is_tenant_member(id));
drop policy if exists member_read_within_tenant on public.tenant_members;
create policy member_read_within_tenant on public.tenant_members
  for select to authenticated using (public.is_tenant_member(tenant_id));
drop policy if exists file_read_within_tenant on public.files;
create policy file_read_within_tenant on public.files
  for select to authenticated using (public.is_tenant_member(tenant_id));
drop policy if exists version_read_within_tenant on public.file_versions;
create policy version_read_within_tenant on public.file_versions
  for select to authenticated using (public.is_tenant_member(tenant_id));
drop policy if exists share_read_within_tenant on public.share_links;
create policy share_read_within_tenant on public.share_links
  for select to authenticated using (public.is_tenant_member(tenant_id));
drop policy if exists activity_read_within_tenant on public.activity_events;
create policy activity_read_within_tenant on public.activity_events
  for select to authenticated using (public.is_tenant_member(tenant_id));

-- Browser roles get read access only. Inserts, updates, deletes, and every
-- storage object operation go through Edge Functions using service role.
revoke all on public.tenants, public.tenant_members, public.files,
  public.file_versions, public.share_links, public.activity_events from anon, authenticated;
grant select on public.tenants, public.tenant_members, public.files,
  public.file_versions, public.share_links, public.activity_events to authenticated;
grant usage on schema public to authenticated, service_role;
grant all on public.tenants, public.tenant_members, public.files,
  public.file_versions, public.share_links, public.activity_events to service_role;
grant usage, select on sequence public.activity_events_id_seq to service_role;

-- Function execute is granted to PUBLIC by PostgreSQL unless revoked. Keep the
-- membership helper private, and expose the other user-scoped helpers only to
-- authenticated users.
revoke all on function public.user_is_tenant_member(uuid, uuid) from public, anon, authenticated;
grant execute on function public.user_is_tenant_member(uuid, uuid) to service_role;
revoke all on function public.is_tenant_member(uuid) from public, anon;
revoke all on function public.create_workspace(text) from public, anon, authenticated;
revoke all on function public.redeem_workspace_invite(text) from public, anon, authenticated;
revoke all on function public.tenant_usage(uuid) from public, anon, authenticated;
grant execute on function public.is_tenant_member(uuid) to authenticated;
grant execute on function public.create_workspace(text) to authenticated;
grant execute on function public.redeem_workspace_invite(text) to authenticated;
grant execute on function public.tenant_usage(uuid) to authenticated;
revoke all on function public.commit_file_version(uuid, uuid, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.commit_file_version(uuid, uuid, text, text, bigint, text) to service_role;

-- Create a private Storage bucket named campusdrive-files in Supabase.
-- Do not add browser INSERT/UPDATE/DELETE policies to storage.objects. The
-- Edge Functions use the service-role client after checking the tenant.
