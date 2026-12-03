// Shapes returned by the database functions the app calls. The SQL in supabase/migrations is the
// source of truth; keep these in step with it.
import type { Locale, LocalizedText } from '@/lib/i18n/config';

export const SUBSCRIPTION_STATUSES = [
  'pending_payment',
  'trial',
  'active',
  'payment_overdue',
  'grace_period',
  'suspended',
  'cancelled',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export function isSubscriptionStatus(value: unknown): value is SubscriptionStatus {
  return typeof value === 'string' && (SUBSCRIPTION_STATUSES as readonly string[]).includes(value);
}

/** What visitors see: the live page, a demonstration (Pending Payment) or nothing. */
export type PublicMode = 'live' | 'demo' | 'off';

export type Role = 'owner' | 'branch_manager' | 'order_staff' | 'menu_manager';

export type Membership = {
  restaurant_id: string;
  slug: string;
  name: LocalizedText;
  default_locale: Locale;
  role: Role;
  branch_id: string | null;
  public_mode: PublicMode;
  subscription_status: SubscriptionStatus | null;
};

export type SessionContext = {
  user_id: string;
  email: string | null;
  aal: 'aal1' | 'aal2';
  profile: { full_name: string; username: string | null; phone: string | null; locale: Locale } | null;
  admin_role: 'admin' | 'drafts_agent' | null;
  /** true only for an admin signed in with the second factor (aal2) */
  is_platform_admin: boolean;
  memberships: Membership[];
};

export type Plan = {
  id: string;
  code: string;
  name: LocalizedText;
  currency: string;
  setup_fee: number;
  monthly_price: number;
  yearly_price: number | null;
  trial_days: number;
  is_public: boolean;
};

export type RestaurantListRow = {
  id: string;
  slug: string;
  name: LocalizedText;
  created_at: string;
  archived_at: string | null;
  status: SubscriptionStatus | null;
  public_mode: PublicMode;
  plan_code: string | null;
  plan_name: LocalizedText | null;
  current_period_end: string | null;
  trial_ends_on: string | null;
  owner: { user_id: string; full_name: string; username: string | null; phone: string | null; email: string | null } | null;
};

export type RestaurantList = {
  total: number;
  counts: Partial<Record<SubscriptionStatus | 'none', number>>;
  rows: RestaurantListRow[];
};

export type RestaurantMember = {
  membership_id: string;
  user_id: string;
  role: Role;
  branch_id: string | null;
  status: 'active' | 'suspended';
  created_at: string;
  full_name: string;
  username: string | null;
  phone: string | null;
  email: string | null;
  last_sign_in_at: string | null;
};

export type RestaurantProfile = {
  restaurant: {
    id: string;
    slug: string;
    name: LocalizedText;
    description: LocalizedText;
    default_locale: Locale;
    enabled_locales: Locale[];
    currency: string;
    created_at: string;
    archived_at: string | null;
    created_by_name: string | null;
  };
  public_mode: PublicMode;
  main_branch: {
    id: string;
    name: LocalizedText;
    whatsapp_e164: string;
    timezone: string;
    address: LocalizedText;
    prep_minutes: number;
    min_order: number;
  } | null;
  branches_count: number;
  members: RestaurantMember[];
  subscription: {
    id: string;
    status: SubscriptionStatus;
    plan_code: string;
    plan_name: LocalizedText;
    billing_cycle: 'monthly' | 'yearly';
    currency: string;
    setup_fee: number;
    monthly_price: number;
    yearly_price: number | null;
    discount_percent: number;
    discount_ends_on: string | null;
    trial_ends_on: string | null;
    current_period_start: string | null;
    current_period_end: string | null;
    overdue_since: string | null;
    overdue_days: number;
    grace_days: number;
    status_changed_at: string;
    created_at: string;
  } | null;
  invoices: {
    id: string;
    invoice_no: number | null;
    status: 'draft' | 'issued' | 'partially_paid' | 'paid' | 'void';
    currency: string;
    total: number;
    paid: number;
    issue_date: string | null;
    due_date: string | null;
    period_start: string | null;
    period_end: string | null;
  }[];
  payments: {
    id: string;
    kind: 'payment' | 'reversal';
    amount: number;
    currency: string;
    method: 'cash' | 'bank_transfer' | 'card' | 'other';
    paid_at: string;
    reference: string | null;
    invoice_no: number | null;
    recorded_by_name: string | null;
  }[];
  billing_events: {
    id: number;
    event: string;
    from_status: SubscriptionStatus | null;
    to_status: SubscriptionStatus | null;
    as_of: string;
    created_at: string;
    actor_kind: 'user' | 'system';
    actor_name: string | null;
    data: Record<string, unknown>;
  }[];
  notes: { id: string; body: string; created_at: string; author_name: string | null }[];
  stats: {
    categories: number;
    products: number;
    orders_total: number;
    orders_30d: number;
    open_tickets: number;
    ai_cost_month_usd: number;
  };
};

export type FoundUser = {
  user_id: string;
  email: string;
  full_name: string | null;
  username: string | null;
  phone: string | null;
  is_platform_admin: boolean;
  restaurants: { id: string; slug: string; name: LocalizedText; role: Role }[];
};
