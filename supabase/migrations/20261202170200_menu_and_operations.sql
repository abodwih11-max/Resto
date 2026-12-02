-- Menu (shared by all branches of a restaurant) and branch operations.
-- Every row carries restaurant_id; every parent exposes unique (id, restaurant_id) and every
-- child references it with a composite foreign key, so the database itself refuses a link
-- between two restaurants (for example a product placed in another restaurant's category).

------------------------------------------------------------------------------
-- Menu
------------------------------------------------------------------------------

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name jsonb not null check (private.is_localized(name)),
  slug extensions.citext not null check (private.is_slug(slug::text)),
  sort_order int not null default 0,
  is_visible boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, restaurant_id)
);
create unique index categories_slug on public.categories (restaurant_id, slug) where deleted_at is null;

create table public.products (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  category_id uuid not null,
  kind text not null default 'simple' check (kind in ('simple', 'combo')),
  slug extensions.citext not null check (private.is_slug(slug::text)),
  name jsonb not null check (private.is_localized(name)),
  description jsonb not null default '{}'::jsonb check (private.is_localized_or_empty(description)),
  -- null when the product is sold only through its variants (sizes)
  base_price numeric(10, 2) check (base_price >= 0),
  is_featured boolean not null default false,
  is_new boolean not null default false,
  is_visible boolean not null default true,
  is_available boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, restaurant_id),
  foreign key (category_id, restaurant_id) references public.categories (id, restaurant_id) on delete restrict
);
create unique index products_slug on public.products (restaurant_id, slug) where deleted_at is null;
create index products_category on public.products (restaurant_id, category_id);

create table public.product_images (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  product_id uuid not null,
  storage_path text not null,
  alt jsonb not null default '{}'::jsonb check (private.is_localized_or_empty(alt)),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  foreign key (product_id, restaurant_id) references public.products (id, restaurant_id) on delete cascade,
  -- storage paths always start with the owning restaurant's id (storage policies rely on it)
  check (split_part(storage_path, '/', 1) = restaurant_id::text)
);
create index product_images_product on public.product_images (product_id);

-- Sizes: each variant carries its FULL price (regular 45, double 59), not a difference.
create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  product_id uuid not null,
  name jsonb not null check (private.is_localized(name)),
  price numeric(10, 2) not null check (price >= 0),
  is_default boolean not null default false,
  is_available boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, restaurant_id),
  foreign key (product_id, restaurant_id) references public.products (id, restaurant_id) on delete cascade
);
create index product_variants_product on public.product_variants (product_id);
create unique index product_variants_one_default on public.product_variants (product_id)
  where is_default and deleted_at is null;

create table public.addon_groups (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name jsonb not null check (private.is_localized(name)),
  min_select int not null default 0 check (min_select between 0 and 20),
  max_select int check (max_select is null or max_select between greatest(min_select, 1) and 50),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, restaurant_id)
);

-- Add-ons carry a price difference (+5); free options have price 0.
create table public.addons (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  group_id uuid not null,
  name jsonb not null check (private.is_localized(name)),
  price numeric(10, 2) not null default 0 check (price >= 0),
  is_available boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, restaurant_id),
  foreign key (group_id, restaurant_id) references public.addon_groups (id, restaurant_id) on delete cascade
);
create index addons_group on public.addons (group_id);

create table public.product_addon_groups (
  restaurant_id uuid not null,
  product_id uuid not null,
  group_id uuid not null,
  sort_order int not null default 0,
  primary key (product_id, group_id),
  foreign key (product_id, restaurant_id) references public.products (id, restaurant_id) on delete cascade,
  foreign key (group_id, restaurant_id) references public.addon_groups (id, restaurant_id) on delete cascade
);
create index product_addon_groups_group on public.product_addon_groups (group_id);

------------------------------------------------------------------------------
-- Branch operations
------------------------------------------------------------------------------

-- day_of_week follows extract(dow): 0 = Sunday. closes_at < opens_at means the shift ends
-- after midnight (18:00 to 02:00 is one working night). closes_at = 24:00 means midnight.
create table public.opening_hours (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  branch_id uuid not null,
  day_of_week smallint not null check (day_of_week between 0 and 6),
  opens_at time not null,
  closes_at time not null check (closes_at <> opens_at),
  foreign key (branch_id, restaurant_id) references public.branches (id, restaurant_id) on delete cascade
);
create index opening_hours_branch on public.opening_hours (branch_id, day_of_week);

create table public.branch_closures (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  branch_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  reason jsonb not null default '{}'::jsonb check (private.is_localized_or_empty(reason)),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  foreign key (branch_id, restaurant_id) references public.branches (id, restaurant_id) on delete cascade
);
create index branch_closures_branch on public.branch_closures (branch_id, ends_at);

create table public.delivery_zones (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  branch_id uuid not null,
  name jsonb not null check (private.is_localized(name)),
  fee numeric(10, 2) not null default 0 check (fee >= 0),
  -- optional per-zone minimum; the branch minimum always applies too
  min_order numeric(10, 2) check (min_order >= 0),
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, restaurant_id, branch_id),
  foreign key (branch_id, restaurant_id) references public.branches (id, restaurant_id) on delete cascade
);
create index delivery_zones_branch on public.delivery_zones (branch_id);
