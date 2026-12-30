-- AB-001: připravit administrátorem až po bezpečnostní a provozní oponentuře.
-- Tento soubor se v aplikaci automaticky nespouští.
create table if not exists project_images (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references projects(id) on delete cascade,
  storage_key text not null unique, view_type text not null check (view_type in ('interior','exterior')),
  caption text not null default '', media_type text not null, width int not null, height int not null,
  size_bytes bigint not null, created_at timestamptz not null default now(), deletion_state text not null default 'active'
);
alter table project_images add column if not exists format text not null default 'JPEG';
alter table project_images add column if not exists n_frames int not null default 1;
alter table project_images add column if not exists deleted_at timestamptz;
create table if not exists visualization_briefs (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references projects(id) on delete cascade,
  revision int not null, source_image_id uuid not null references project_images(id), view_type text not null,
  change_requests text not null default '', preserve_requirements jsonb not null default '[]', style text not null default '',
  materials text not null default '', colors text not null default '', limitations text not null default '',
  confirmed_at timestamptz not null, unique(project_id, revision)
);
create table if not exists visualization_runs (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references projects(id) on delete cascade,
  brief_id uuid not null references visualization_briefs(id), status text not null, idempotency_key text not null,
  provider_request_id text, output_storage_key text, prompt_snapshot text not null, model_version text,
  seed bigint, error_code text, created_at timestamptz not null default now(), completed_at timestamptz,
  unique(project_id, idempotency_key)
);
alter table visualization_runs add column if not exists source_image_id uuid references project_images(id);
alter table visualization_runs add column if not exists brief_revision int;

-- Service-role backend calls still pass through explicit ownership checks. These
-- policies protect direct Supabase clients and storage if a client is ever used.
alter table project_images enable row level security;
alter table visualization_briefs enable row level security;
alter table visualization_runs enable row level security;
drop policy if exists ab001_images_owner on project_images;
drop policy if exists ab001_briefs_owner on visualization_briefs;
drop policy if exists ab001_runs_owner on visualization_runs;
create policy ab001_images_owner on project_images for all using (
  exists (select 1 from projects p where p.id = project_id and p.user_id = auth.uid())
) with check (
  exists (select 1 from projects p where p.id = project_id and p.user_id = auth.uid())
);
create policy ab001_briefs_owner on visualization_briefs for all using (
  exists (select 1 from projects p where p.id = project_id and p.user_id = auth.uid())
) with check (
  exists (select 1 from projects p where p.id = project_id and p.user_id = auth.uid())
);
create policy ab001_runs_owner on visualization_runs for all using (
  exists (select 1 from projects p where p.id = project_id and p.user_id = auth.uid())
) with check (
  exists (select 1 from projects p where p.id = project_id and p.user_id = auth.uid())
);

-- These indexes/triggers are the atomic boundary; application-side counts are
-- only friendly early errors and cannot be used as concurrency guarantees.
create unique index if not exists visualization_one_active_per_project
  on visualization_runs(project_id) where status in ('running', 'unknown');

create or replace function ab001_limit_project_images() returns trigger language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.project_id::text, 1));
  if (select count(*) from project_images where project_id = new.project_id and deletion_state = 'active'
      and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)) >= 5 then
    raise exception 'AB001_IMAGE_LIMIT';
  end if;
  return new;
end $$;
drop trigger if exists ab001_image_limit on project_images;
create trigger ab001_image_limit before insert or update of deletion_state on project_images
for each row when (new.deletion_state = 'active') execute function ab001_limit_project_images();

create or replace function ab001_limit_visualization_runs() returns trigger language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.project_id::text, 2));
  if (select count(*) from visualization_runs where project_id = new.project_id
      and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)) >= 10 then
    raise exception 'AB001_VARIANT_LIMIT';
  end if;
  return new;
end $$;
drop trigger if exists ab001_variant_limit on visualization_runs;
create trigger ab001_variant_limit before insert on visualization_runs
for each row execute function ab001_limit_visualization_runs();

-- The bucket itself must be private. These policies allow only the owner of the
-- first path segment to access objects; no public URL policy is created.
insert into storage.buckets (id, name, public) values ('project-images', 'project-images', false)
on conflict (id) do update set public = false;
drop policy if exists ab001_storage_owner_read on storage.objects;
drop policy if exists ab001_storage_owner_write on storage.objects;
drop policy if exists ab001_storage_owner_delete on storage.objects;
create policy ab001_storage_owner_read on storage.objects for select using (
  bucket_id = 'project-images' and (storage.foldername(name))[1] = auth.uid()::text
);
create policy ab001_storage_owner_write on storage.objects for insert with check (
  bucket_id = 'project-images' and (storage.foldername(name))[1] = auth.uid()::text
);
create policy ab001_storage_owner_delete on storage.objects for delete using (
  bucket_id = 'project-images' and (storage.foldername(name))[1] = auth.uid()::text
);
-- Rollback: disable AB001_GENERATION_ENABLED, then remove rows/objects and drop these tables in reverse order.
