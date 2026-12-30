-- AB-001: připravit administrátorem až po bezpečnostní a provozní oponentuře.
-- Tento soubor se v aplikaci automaticky nespouští.
create table if not exists project_images (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references projects(id) on delete cascade,
  storage_key text not null unique, view_type text not null check (view_type in ('interior','exterior')),
  caption text not null default '', media_type text not null, width int not null, height int not null,
  size_bytes bigint not null, created_at timestamptz not null default now(), deletion_state text not null default 'active'
);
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
-- Rollback: disable AB001_GENERATION_ENABLED, then remove rows/objects and drop these tables in reverse order.
