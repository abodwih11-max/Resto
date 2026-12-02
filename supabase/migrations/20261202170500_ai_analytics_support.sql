-- AI menu designer jobs, design history, privacy-friendly analytics, and support tickets.

create table public.ai_jobs (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  type text not null check (type in ('menu_extraction', 'design_suggestion', 'marketing_copy', 'design_command')),
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'needs_review', 'approved', 'failed', 'cancelled')),
  input jsonb not null default '{}'::jsonb,
  draft jsonb,                        -- extracted menu / proposed design, separate from the live menu
  issues jsonb not null default '[]'::jsonb,   -- every doubt flagged for human review
  error text,
  attempts int not null default 0,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  approved_by uuid references public.profiles (id),
  approved_at timestamptz,
  unique (id, restaurant_id)
);
create index ai_jobs_queue on public.ai_jobs (created_at) where status = 'queued';
create index ai_jobs_restaurant on public.ai_jobs (restaurant_id, created_at desc);

create table public.ai_job_files (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  job_id uuid not null,
  kind text not null check (kind in ('logo', 'menu_pdf', 'menu_image', 'food_photo', 'spreadsheet', 'document', 'brand_guide')),
  storage_path text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  status text not null default 'uploaded' check (status in ('uploaded', 'processed', 'rejected')),
  created_at timestamptz not null default now(),
  foreign key (job_id, restaurant_id) references public.ai_jobs (id, restaurant_id) on delete cascade,
  check (split_part(storage_path, '/', 1) = restaurant_id::text)
);
create index ai_job_files_job on public.ai_job_files (job_id);

create table public.ai_usage (
  id bigint generated always as identity primary key,
  restaurant_id uuid not null,
  job_id uuid,
  task text not null,
  model text not null,
  input_tokens int not null default 0 check (input_tokens >= 0),
  output_tokens int not null default 0 check (output_tokens >= 0),
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  created_at timestamptz not null default now(),
  foreign key (job_id, restaurant_id) references public.ai_jobs (id, restaurant_id)
);
create index ai_usage_restaurant on public.ai_usage (restaurant_id, created_at);

create table public.design_versions (
  id bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  spec jsonb not null check (jsonb_typeof(spec) = 'object'),
  source text not null check (source in ('manual', 'ai_suggestion', 'ai_command')),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index design_versions_restaurant on public.design_versions (restaurant_id, id desc);

-- No personal data: no IP, no phone. session_hash is a rotating, salted hash.
create table public.analytics_events (
  id bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id uuid,
  occurred_at timestamptz not null default now(),
  session_hash text not null check (length(session_hash) between 8 and 128),
  event text not null check (event in ('menu_view', 'product_view', 'add_to_cart', 'checkout_start', 'order_placed', 'whatsapp_open')),
  product_id uuid,
  source text check (source is null or length(source) <= 60),
  locale text check (locale in ('ar', 'he', 'en')),
  foreign key (branch_id, restaurant_id) references public.branches (id, restaurant_id) on delete cascade
);
create index analytics_events_restaurant on public.analytics_events (restaurant_id, occurred_at);

create table public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  created_by uuid references public.profiles (id),
  subject text not null check (length(subject) between 3 and 150),
  body text not null check (length(body) between 1 and 5000),
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'closed')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index support_tickets_restaurant on public.support_tickets (restaurant_id, created_at desc);
