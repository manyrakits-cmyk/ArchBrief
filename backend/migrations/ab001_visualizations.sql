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
alter table visualization_runs add column if not exists estimated_cost_usd numeric(12,6);
alter table visualization_runs add column if not exists provider_name text;
alter table visualization_runs add column if not exists deleted_at timestamptz;
alter table visualization_runs add column if not exists deleted_by uuid;

-- Empty until an administrator explicitly approves a non-production budget.
-- The backend also validates the environment-bound mock policy before a run.
create table if not exists ab001_generation_policy (
  id boolean primary key default true check (id),
  approved_budget_usd numeric(12,6) not null check (approved_budget_usd > 0),
  approved_run_limit int not null check (approved_run_limit > 0),
  approved_daily_limit int not null check (approved_daily_limit > 0),
  provider_name text not null,
  model_version text not null,
  updated_at timestamptz not null default now()
);

-- Service-role backend calls still pass through explicit ownership checks. These
-- policies protect direct Supabase clients and storage if a client is ever used.
alter table project_images enable row level security;
alter table visualization_briefs enable row level security;
alter table visualization_runs enable row level security;
drop policy if exists ab001_images_owner on project_images;
drop policy if exists ab001_images_owner_read on project_images;
drop policy if exists ab001_images_owner_insert on project_images;
drop policy if exists ab001_briefs_owner on visualization_briefs;
drop policy if exists ab001_briefs_owner_read on visualization_briefs;
drop policy if exists ab001_runs_owner on visualization_runs;
drop policy if exists ab001_runs_owner_read on visualization_runs;
create policy ab001_images_owner_read on project_images for select using (
  exists (select 1 from projects p where p.id = project_id and p.user_id = auth.uid())
);
create policy ab001_images_owner_insert on project_images for insert with check (
  exists (select 1 from projects p where p.id = project_id and p.user_id = auth.uid())
  and storage_key = auth.uid()::text || '/' || project_id::text || '/' || id::text || '.jpg'
);
-- No client UPDATE/DELETE policy: image keys and tombstones are server-owned.
create policy ab001_briefs_owner_read on visualization_briefs for select using (
  exists (select 1 from projects p where p.id = project_id and p.user_id = auth.uid())
);
create policy ab001_runs_owner_read on visualization_runs for select using (
  exists (select 1 from projects p where p.id = project_id and p.user_id = auth.uid())
);

-- Cross-table invariants are not implied by a same-project check on the row.
create or replace function ab001_validate_visualization_links() returns trigger language plpgsql as $$
declare brief_project uuid; source_project uuid;
begin
  select project_id into brief_project from visualization_briefs where id = new.brief_id;
  select project_id into source_project from project_images where id = new.source_image_id;
  if brief_project is null or source_project is null or brief_project <> new.project_id or source_project <> new.project_id then
    raise exception 'AB001_PROJECT_LINK_MISMATCH';
  end if;
  return new;
end $$;
drop trigger if exists ab001_visualization_link_check on visualization_runs;
create constraint trigger ab001_visualization_link_check after insert or update on visualization_runs
for each row initially immediate execute function ab001_validate_visualization_links();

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
declare run_cap int; daily_cap int;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.project_id::text, 2));
  select approved_run_limit, approved_daily_limit into run_cap, daily_cap from ab001_generation_policy where id = true;
  if run_cap is null or daily_cap is null then raise exception 'AB001_POLICY_MISSING'; end if;
  if (select count(*) from visualization_runs where project_id = new.project_id
      and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)) >= run_cap then
    raise exception 'AB001_VARIANT_LIMIT';
  end if;
  if (select count(*) from visualization_runs where project_id = new.project_id
      and created_at::date = current_date
      and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)) >= daily_cap then
    raise exception 'AB001_DAILY_LIMIT';
  end if;
  return new;
end $$;
drop trigger if exists ab001_variant_limit on visualization_runs;
create trigger ab001_variant_limit before insert on visualization_runs
for each row execute function ab001_limit_visualization_runs();

create or replace function ab001_limit_visualization_budget() returns trigger language plpgsql as $$
declare cap numeric; policy_provider text; policy_model text;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.project_id::text, 3));
  select approved_budget_usd, provider_name, model_version
    into cap, policy_provider, policy_model from ab001_generation_policy where id = true;
  if cap is null or policy_provider is null or policy_model is null then raise exception 'AB001_POLICY_MISSING'; end if;
  if new.estimated_cost_usd is null
     or new.estimated_cost_usd::text in ('NaN', 'Infinity', '-Infinity')
     or new.estimated_cost_usd <= 0 then
    raise exception 'AB001_INVALID_COST';
  end if;
  if new.provider_name is distinct from policy_provider
     or new.model_version is distinct from policy_model then
    raise exception 'AB001_PROVIDER_MODEL_MISMATCH';
  end if;
  if (select coalesce(sum(estimated_cost_usd), 0) from visualization_runs
      where project_id = new.project_id
      and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)) + coalesce(new.estimated_cost_usd, 0) > cap then
    raise exception 'AB001_BUDGET_LIMIT';
  end if;
  return new;
end $$;
drop trigger if exists ab001_budget_limit on visualization_runs;
create trigger ab001_budget_limit before insert on visualization_runs
for each row execute function ab001_limit_visualization_budget();

-- The bucket itself must be private. These policies allow only the owner of the
-- first path segment to access objects; no public URL policy is created.
insert into storage.buckets (id, name, public) values ('project-images', 'project-images', false)
on conflict (id) do update set public = false;
drop policy if exists ab001_storage_owner_read on storage.objects;
drop policy if exists ab001_storage_owner_write on storage.objects;
drop policy if exists ab001_storage_owner_delete on storage.objects;
create policy ab001_storage_owner_read on storage.objects for select using (
  bucket_id = 'project-images' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or ((storage.foldername(name))[1] = 'visualizations' and exists (
      select 1 from visualization_runs r join projects p on p.id = r.project_id
      where r.id::text = (storage.foldername(name))[2] and p.user_id = auth.uid()
    ))
  )
);
create policy ab001_storage_owner_write on storage.objects for insert with check (
  bucket_id = 'project-images' and (storage.foldername(name))[1] = auth.uid()::text
);
create policy ab001_storage_owner_delete on storage.objects for delete using (
  bucket_id = 'project-images' and (storage.foldername(name))[1] = auth.uid()::text
);
-- Rollback: disable AB001_GENERATION_ENABLED, then remove rows/objects and drop these tables in reverse order.
