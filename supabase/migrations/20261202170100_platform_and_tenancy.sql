-- Platform tables (not tied to a restaurant) and the tenancy core:
-- restaurants, branches (every restaurant has a main branch), memberships and roles.

------------------------------------------------------------------------------
-- Platform
------------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '' check (length(full_name) <= 100),
  username extensions.citext unique
    check (username::text ~ '^[a-z0-9_.]{3,30}$'),
  phone text check (phone is null or private.is_e164(phone)),
  locale text not null default 'ar' check (locale in ('ar', 'he', 'en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.platform_admins (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  -- drafts_agent: the Phase 2 Claude connector, limited to dedicated draft RPCs
  role text not null default 'admin' check (role in ('admin', 'drafts_agent')),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table public.role_permissions (
  role text not null check (role in ('owner', 'branch_manager', 'order_staff', 'menu_manager')),
  permission text not null,
  primary key (role, permission)
);

create table public.platform_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);

create table public.admin_audit_logs (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_id uuid,
  actor_kind text not null check (actor_kind in ('user', 'system', 'api_key')),
  restaurant_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  before jsonb,
  after jsonb
);
create index admin_audit_logs_restaurant on public.admin_audit_logs (restaurant_id, occurred_at desc);
create index admin_audit_logs_entity on public.admin_audit_logs (entity, entity_id);

create table public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code extensions.citext not null unique check (private.is_slug(code::text)),
  name jsonb not null check (private.is_localized(name)),
  currency char(3) not null default 'ILS',
  setup_fee numeric(10, 2) not null default 0 check (setup_fee >= 0),
  monthly_price numeric(10, 2) not null check (monthly_price >= 0),
  yearly_price numeric(10, 2) check (yearly_price >= 0),
  trial_days int not null default 0 check (trial_days between 0 and 90),
  overdue_days int not null default 3 check (overdue_days between 0 and 30),
  grace_days int not null default 7 check (grace_days between 0 and 60),
  ai_monthly_limit_usd numeric(10, 2) not null default 5 check (ai_monthly_limit_usd >= 0),
  features jsonb not null default '{}'::jsonb check (jsonb_typeof(features) = 'object'),
  is_public boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.platform_expenses (
  id uuid primary key default gen_random_uuid(),
  month date not null check (extract(day from month) = 1),
  category text not null check (length(category) between 1 and 60),
  amount numeric(10, 2) not null check (amount >= 0),
  currency char(3) not null default 'ILS',
  note text,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

-- Gap-free counters (order numbers per restaurant, invoice numbers for the platform).
create table private.number_sequences (
  scope text not null,
  restaurant_id uuid,
  next_value bigint not null,
  constraint number_sequences_key unique nulls not distinct (scope, restaurant_id)
);

-- Fixed-window rate limiting shared by all server instances.
create table private.rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (key, window_start)
);

------------------------------------------------------------------------------
-- Tenancy
------------------------------------------------------------------------------

create table public.restaurants (
  id uuid primary key default gen_random_uuid(),
  slug extensions.citext not null unique
    check (private.is_slug(slug::text) and length(slug) between 3 and 40
           and not private.is_reserved_slug(slug::text)),
  name jsonb not null check (private.is_localized(name)),
  description jsonb not null default '{}'::jsonb check (private.is_localized_or_empty(description)),
  default_locale text not null default 'ar' check (default_locale in ('ar', 'he', 'en')),
  enabled_locales text[] not null default array['ar']
    check (enabled_locales <@ array['ar', 'he', 'en'] and cardinality(enabled_locales) >= 1),
  currency char(3) not null default 'ILS',
  seo jsonb not null default '{}'::jsonb check (jsonb_typeof(seo) = 'object'),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (default_locale = any (enabled_locales))
);

create table public.branches (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name jsonb not null check (private.is_localized(name)),
  is_main boolean not null default false,
  whatsapp_e164 text not null check (private.is_e164(whatsapp_e164)),
  address jsonb not null default '{}'::jsonb check (private.is_localized_or_empty(address)),
  latitude numeric(9, 6) check (latitude between -90 and 90),
  longitude numeric(9, 6) check (longitude between -180 and 180),
  timezone text not null default 'Asia/Jerusalem' check (private.is_valid_timezone(timezone)),
  prep_minutes int not null default 20 check (prep_minutes between 0 and 240),
  min_order numeric(10, 2) not null default 0 check (min_order >= 0),
  accepts_delivery boolean not null default true,
  accepts_pickup boolean not null default true,
  temp_closed_until timestamptz,
  orders_paused_until timestamptz,
  auto_cancel_new_minutes int not null default 360 check (auto_cancel_new_minutes between 15 and 2880),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- target of composite foreign keys: a child row's branch must belong to the child's restaurant
  unique (id, restaurant_id)
);
create unique index branches_one_main on public.branches (restaurant_id) where is_main;
create index branches_restaurant on public.branches (restaurant_id);

create table public.restaurant_users (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('owner', 'branch_manager', 'order_staff', 'menu_manager')),
  -- null = every branch of the restaurant; a value = this branch only
  branch_id uuid,
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  foreign key (branch_id, restaurant_id) references public.branches (id, restaurant_id) on delete cascade,
  constraint restaurant_users_unique unique nulls not distinct (restaurant_id, user_id, branch_id),
  check (role not in ('owner', 'menu_manager') or branch_id is null),
  check (role <> 'branch_manager' or branch_id is not null)
);
create index restaurant_users_user on public.restaurant_users (user_id);

create table public.restaurant_branding (
  restaurant_id uuid primary key references public.restaurants (id) on delete cascade,
  template text not null default 'modern' check (template in ('modern', 'fast_food')),
  colors jsonb not null default '{}'::jsonb check (jsonb_typeof(colors) = 'object'),
  font text not null default 'system' check (length(font) <= 60),
  button_style text not null default 'rounded' check (button_style in ('rounded', 'pill', 'square')),
  card_style text not null default 'elevated' check (card_style in ('elevated', 'outlined', 'flat')),
  image_size text not null default 'medium' check (image_size in ('small', 'medium', 'large')),
  logo_path text,
  cover_path text,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  check (logo_path is null or split_part(logo_path, '/', 1) = restaurant_id::text),
  check (cover_path is null or split_part(cover_path, '/', 1) = restaurant_id::text)
);

-- Internal notes by the platform admin; the restaurant never sees them.
create table public.restaurant_notes (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  author_id uuid references public.profiles (id),
  body text not null check (length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index restaurant_notes_restaurant on public.restaurant_notes (restaurant_id, created_at desc);
