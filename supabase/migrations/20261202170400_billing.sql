-- Billing: one current subscription per restaurant, invoices with line items,
-- an append-only payments ledger (corrections are reversal rows), and the subscription history.
-- A restaurant's public status IS its subscription status (no separate status column).

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null unique references public.restaurants (id) on delete cascade,
  plan_id uuid not null references public.subscription_plans (id),
  status text not null default 'pending_payment'
    check (status in ('pending_payment', 'trial', 'active', 'payment_overdue', 'grace_period', 'suspended', 'cancelled')),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'yearly')),
  -- prices copied from the plan when subscribing: a later plan price change never touches them
  currency char(3) not null default 'ILS',
  setup_fee numeric(10, 2) not null default 0 check (setup_fee >= 0),
  monthly_price numeric(10, 2) not null check (monthly_price >= 0),
  yearly_price numeric(10, 2) check (yearly_price >= 0),
  overdue_days int not null check (overdue_days between 0 and 30),
  grace_days int not null check (grace_days between 0 and 60),
  discount_percent numeric(5, 2) not null default 0 check (discount_percent between 0 and 100),
  discount_ends_on date,
  trial_ends_on date,                 -- last day of the trial (inclusive)
  current_period_start date,
  current_period_end date,            -- last paid day (inclusive)
  overdue_since date,                 -- first unpaid day
  status_changed_at timestamptz not null default now(),
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, restaurant_id),
  check (status <> 'trial' or trial_ends_on is not null),
  check (current_period_end is null or (current_period_start is not null and current_period_end >= current_period_start)),
  check (status not in ('payment_overdue', 'grace_period', 'suspended') or overdue_since is not null)
);
create index subscriptions_status on public.subscriptions (status);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  subscription_id uuid not null,
  invoice_no bigint unique,           -- assigned when issued, platform-wide sequence
  status text not null default 'draft'
    check (status in ('draft', 'issued', 'partially_paid', 'paid', 'void')),
  period_start date,
  period_end date,
  issue_date date,
  due_date date,
  currency char(3) not null,
  subtotal numeric(10, 2) not null default 0 check (subtotal >= 0),
  discount numeric(10, 2) not null default 0 check (discount >= 0),
  tax_rate numeric(5, 4) not null default 0 check (tax_rate between 0 and 1),
  tax_amount numeric(10, 2) not null default 0 check (tax_amount >= 0),
  total numeric(10, 2) not null default 0 check (total >= 0),
  external_doc_id text,               -- official tax document from the invoicing provider (Phase 2)
  allocation_number text,             -- Israeli allocation number when required
  void_reason text,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  issued_at timestamptz,
  voided_at timestamptz,
  unique (id, restaurant_id),
  foreign key (subscription_id, restaurant_id) references public.subscriptions (id, restaurant_id),
  check (status = 'draft' or invoice_no is not null),
  check (total = subtotal - discount + tax_amount),
  check (period_end is null or (period_start is not null and period_end >= period_start)),
  check (status <> 'void' or void_reason is not null)
);
create index invoices_restaurant on public.invoices (restaurant_id, created_at desc);

create table public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  invoice_id uuid not null,
  kind text not null check (kind in ('setup_fee', 'subscription', 'adjustment')),
  description jsonb not null check (private.is_localized(description)),
  quantity numeric(10, 2) not null default 1 check (quantity > 0),
  unit_amount numeric(10, 2) not null,
  amount numeric(10, 2) not null,
  foreign key (invoice_id, restaurant_id) references public.invoices (id, restaurant_id) on delete cascade,
  check (amount = round(quantity * unit_amount, 2))
);
create index invoice_items_invoice on public.invoice_items (invoice_id);

-- Ledger: never updated or deleted. A mistake is corrected by a 'reversal' row (negative amount).
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  invoice_id uuid not null,
  kind text not null check (kind in ('payment', 'reversal')),
  amount numeric(10, 2) not null,
  currency char(3) not null,
  method text not null check (method in ('cash', 'bank_transfer', 'card', 'other')),
  paid_at timestamptz not null,
  reference text check (reference is null or length(reference) <= 120),
  proof_path text,                    -- private bucket, admin only
  reverses_payment_id uuid unique references public.payments (id),
  note text check (note is null or length(note) <= 500),
  recorded_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  foreign key (invoice_id, restaurant_id) references public.invoices (id, restaurant_id),
  check (
    (kind = 'payment' and amount > 0 and reverses_payment_id is null)
    or (kind = 'reversal' and amount < 0 and reverses_payment_id is not null)
  ),
  check (proof_path is null or split_part(proof_path, '/', 1) = restaurant_id::text)
);
create index payments_invoice on public.payments (invoice_id);
create index payments_restaurant on public.payments (restaurant_id, paid_at desc);

create table public.billing_events (
  id bigint generated always as identity primary key,
  restaurant_id uuid not null,
  subscription_id uuid not null,
  event text not null,
  from_status text,
  to_status text,
  as_of date not null,
  actor_kind text not null check (actor_kind in ('user', 'system')),
  actor_id uuid,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (subscription_id, restaurant_id) references public.subscriptions (id, restaurant_id)
);
create index billing_events_subscription on public.billing_events (subscription_id, id);

-- Outbox and log in one: rows are queued here and sent by the mail worker.
create table public.notification_logs (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid references public.restaurants (id) on delete set null,
  channel text not null default 'email' check (channel in ('email', 'whatsapp')),
  template text not null,
  recipient text not null,
  locale text not null default 'ar' check (locale in ('ar', 'he', 'en')),
  payload jsonb not null default '{}'::jsonb,
  dedup_key text unique,              -- e.g. 'overdue:<subscription>:<date>': one reminder per event
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  provider_message_id text,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index notification_logs_queue on public.notification_logs (next_attempt_at) where status = 'queued';
