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

// ---------------------------------------------------------------------------------------------
// The restaurant's own dashboard (milestone 4)
// ---------------------------------------------------------------------------------------------

export const TEMPLATES = ['modern', 'fast_food'] as const;
export const FONTS = ['plex', 'noto', 'system'] as const;
export const BUTTON_STYLES = ['rounded', 'pill', 'square'] as const;
export const CARD_STYLES = ['elevated', 'outlined', 'flat'] as const;
export const IMAGE_SIZES = ['small', 'medium', 'large'] as const;
export const COLOR_KEYS = ['primary', 'background', 'text'] as const;

export type Template = (typeof TEMPLATES)[number];
export type Font = (typeof FONTS)[number];
export type ButtonStyle = (typeof BUTTON_STYLES)[number];
export type CardStyle = (typeof CARD_STYLES)[number];
export type ImageSize = (typeof IMAGE_SIZES)[number];
export type ColorKey = (typeof COLOR_KEYS)[number];

export type Branding = {
  template: Template;
  colors: Partial<Record<ColorKey, string>>;
  font: string;
  button_style: ButtonStyle;
  card_style: CardStyle;
  image_size: ImageSize;
  logo_path: string | null;
  cover_path: string | null;
};

export type DashboardBranch = {
  id: string;
  name: LocalizedText;
  is_main: boolean;
  open_now: boolean;
  orders_paused_until: string | null;
  temp_closed_until: string | null;
  accepts_delivery: boolean;
  can_update: boolean;
  can_hours: boolean;
  can_zones: boolean;
  can_pause: boolean;
};

/** dashboard_get_restaurant: what the dashboard shows and what the caller may do. */
export type DashboardRestaurant = {
  restaurant: {
    id: string;
    slug: string;
    name: LocalizedText;
    description: LocalizedText;
    default_locale: Locale;
    enabled_locales: Locale[];
    currency: string;
    /** the main branch's time zone (null before it has one) */
    timezone: string | null;
    /** search-engine texts; empty objects mean "use the automatic ones" */
    seo: { title: LocalizedText; description: LocalizedText };
  };
  public_mode: PublicMode;
  role: Role | null;
  can: {
    menu_read: boolean;
    menu_write: boolean;
    branding_write: boolean;
    restaurant_update: boolean;
    /** orders.read on at least one branch */
    orders: boolean;
    /** customers.block (restaurant-wide) */
    block: boolean;
    /** 'full' with analytics.read, 'products' with analytics.products only */
    stats: StatsScope | null;
  };
  /** orders nobody has looked at yet, in the branches this user sees */
  new_orders: number;
  branding: Branding | null;
  branches: DashboardBranch[];
  stats: {
    categories: number;
    products: number;
    products_with_images: number;
    addon_groups: number;
    hours_days: number;
    active_zones: number;
  };
};

export type MenuImage = { id: string; path: string };
export type MenuVariant = { id: string; name: LocalizedText; price: number; is_default: boolean; is_available: boolean };

export type MenuProduct = {
  id: string;
  slug: string;
  kind: 'simple' | 'combo';
  name: LocalizedText;
  description: LocalizedText;
  base_price: number | null;
  is_visible: boolean;
  is_available: boolean;
  is_featured: boolean;
  is_new: boolean;
  images: MenuImage[];
  variants: MenuVariant[];
  addon_group_ids: string[];
};

export type MenuCategory = { id: string; slug: string; name: LocalizedText; is_visible: boolean; products: MenuProduct[] };

export type MenuAddon = { id: string; name: LocalizedText; price: number; is_available: boolean };

export type MenuAddonGroup = {
  id: string;
  name: LocalizedText;
  min_select: number;
  max_select: number | null;
  addons: MenuAddon[];
  product_count: number;
};

/** menu_get_editor: the whole menu, hidden and sold-out items included. */
export type MenuEditor = { can_write: boolean; categories: MenuCategory[]; addon_groups: MenuAddonGroup[] };

export type OpeningShift = { id: string; day: number; opens: string; closes: string };
export type BranchClosure = { id: string; starts_at: string; ends_at: string; reason: LocalizedText };
export type DeliveryZone = { id: string; name: LocalizedText; fee: number; min_order: number | null; is_active: boolean };

/** branch_get_settings: one branch with its hours, closures and zones. */
export type BranchSettings = {
  branch: {
    id: string;
    name: LocalizedText;
    is_main: boolean;
    whatsapp_e164: string;
    address: LocalizedText;
    timezone: string;
    prep_minutes: number;
    min_order: number;
    accepts_delivery: boolean;
    accepts_pickup: boolean;
    temp_closed_until: string | null;
    orders_paused_until: string | null;
    open_now: boolean;
  };
  can: { update: boolean; hours: boolean; zones: boolean; pause: boolean };
  hours: OpeningShift[];
  closures: BranchClosure[];
  zones: DeliveryZone[];
  branches: { id: string; name: LocalizedText; is_main: boolean }[];
};

// ---------------------------------------------------------------------------------------------
// The restaurant page (milestone 5)
// ---------------------------------------------------------------------------------------------

/** One opening shift: day 0 = Sunday, times as Postgres writes them ("09:00:00", "24:00:00"). */
export type StorefrontShift = { day: number; opens: string; closes: string };

export type StorefrontZone = { id: string; name: LocalizedText; fee: number; min_order: number | null };

export type StorefrontBranch = {
  id: string;
  name: LocalizedText;
  is_main: boolean;
  whatsapp_e164: string;
  address: LocalizedText;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  prep_minutes: number;
  min_order: number;
  accepts_delivery: boolean;
  accepts_pickup: boolean;
  open_now: boolean;
  orders_paused: boolean;
  orders_paused_until: string | null;
  temp_closed_until: string | null;
  /** closure periods running now or starting within a week */
  closures: { starts_at: string; ends_at: string }[];
  hours: StorefrontShift[];
  zones: StorefrontZone[];
};

export type StorefrontAddon = { id: string; name: LocalizedText; price: number; is_available: boolean };

export type StorefrontAddonGroup = {
  id: string;
  name: LocalizedText;
  min_select: number;
  max_select: number | null;
  addons: StorefrontAddon[];
};

export type StorefrontVariant = { id: string; name: LocalizedText; price: number; is_default: boolean; is_available: boolean };

export type StorefrontProduct = {
  id: string;
  slug: string;
  kind: 'simple' | 'combo';
  name: LocalizedText;
  description: LocalizedText;
  base_price: number | null;
  is_featured: boolean;
  is_new: boolean;
  is_available: boolean;
  images: { path: string; alt: LocalizedText }[];
  variants: StorefrontVariant[];
  addon_groups: StorefrontAddonGroup[];
};

export type StorefrontCategory = { id: string; slug: string; name: LocalizedText; products: StorefrontProduct[] };

/** get_storefront: everything visitors may see. Null when the restaurant is unknown or off. */
export type Storefront = {
  mode: 'live' | 'demo';
  restaurant: {
    id: string;
    slug: string;
    name: LocalizedText;
    description: LocalizedText;
    default_locale: Locale;
    enabled_locales: Locale[];
    currency: string;
    seo: { title?: LocalizedText; description?: LocalizedText };
  };
  branding: Branding | null;
  branches: StorefrontBranch[];
  categories: StorefrontCategory[];
};

export const ORDER_STATUSES = ['new', 'pending_confirmation', 'accepted', 'preparing', 'ready', 'completed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type OrderType = 'delivery' | 'pickup';
export type PaymentMethod = 'cash_on_delivery' | 'cash_at_pickup';

export type OrderReceiptLine = {
  line_no: number;
  product_name: LocalizedText;
  variant_name: LocalizedText | null;
  quantity: number;
  unit_price: number;
  options_total: number;
  line_total: number;
  note: string | null;
  options: { group_name: LocalizedText; addon_name: LocalizedText; price: number }[];
};

/**
 * private.order_receipt: what place_order returns (with the customer's details) and what the
 * confirmation page gets through get_order_confirmation (name only).
 */
export type OrderReceipt = {
  order_id: string;
  order_no: number;
  public_token: string;
  status: OrderStatus;
  is_demo: boolean;
  type: OrderType;
  locale: Locale;
  currency: string;
  subtotal: number;
  discount: number;
  delivery_fee: number;
  total: number;
  payment_method: PaymentMethod;
  placed_at: string;
  restaurant: { slug: string; name: LocalizedText };
  branch: { id: string; name: LocalizedText; whatsapp_e164: string; prep_minutes: number };
  zone: { id: string; name: LocalizedText } | null;
  customer: { name: string; phone?: string; address?: string | null; notes?: string | null };
  lines: OrderReceiptLine[];
  /** confirmation page only: why it was cancelled, when the reason is one of the listed ones */
  cancel_reason?: string | null;
};

// ---------------------------------------------------------------------------------------------
// The orders board (orders_board, order_get) and statistics (dashboard_stats), milestone 6
// ---------------------------------------------------------------------------------------------

export type CancelledBy = 'customer' | 'staff' | 'system';

export type BoardOrderLine = {
  line_no: number;
  quantity: number;
  product_name: LocalizedText;
  variant_name: LocalizedText | null;
  /** names of the chosen options, in the order the customer saw them */
  options: LocalizedText[];
  note: string | null;
  line_total: number;
};

export type BoardOrder = {
  id: string;
  order_no: number;
  branch_id: string;
  status: OrderStatus;
  type: OrderType;
  is_demo: boolean;
  locale: Locale;
  /** null once the order was anonymized (data retention) */
  customer_name: string | null;
  customer_phone: string | null;
  zone_name: LocalizedText | null;
  address: string | null;
  notes: string | null;
  subtotal: number;
  delivery_fee: number;
  total: number;
  payment_method: PaymentMethod;
  placed_at: string;
  status_changed_at: string;
  /** when a 'new' order is cancelled if nobody confirms it */
  auto_cancel_at: string | null;
  cancel_reason: string | null;
  cancelled_by: CancelledBy | null;
  lines: BoardOrderLine[];
};

export type BoardBranch = {
  id: string;
  name: LocalizedText;
  is_main: boolean;
  timezone: string;
  orders_paused_until: string | null;
  auto_cancel_new_minutes: number;
  can_update_status: boolean;
  can_pause: boolean;
  can_settings: boolean;
};

export type BoardView = 'active' | 'done';

export type OrdersBoard = {
  view: BoardView;
  currency: string;
  branches: BoardBranch[];
  can_block: boolean;
  counts: Record<'new' | 'pending_confirmation' | 'accepted' | 'preparing' | 'ready' | 'active', number>;
  /** numbers of the 'new' orders, in every view (the open board rings when one appears) */
  new_numbers: number[];
  /** fingerprint the open board compares with orders_board_version */
  version: string;
  orders: BoardOrder[];
  has_more: boolean;
  now: string;
};

export type OrderHistoryEntry = {
  from: OrderStatus | null;
  to: OrderStatus;
  at: string;
  reason: string | null;
  /** member = a person of this restaurant (with actor_name); platform = the platform's team */
  actor: 'customer' | 'system' | 'member' | 'platform';
  actor_name: string | null;
};

export type OrderDetails = OrderReceipt & {
  restaurant_id: string;
  status_changed_at: string;
  accepted_at: string | null;
  ready_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  cancelled_by: CancelledBy | null;
  anonymized: boolean;
  timezone: string;
  auto_cancel_at: string | null;
  /** the steps the order can take now */
  next: OrderStatus[];
  can: { update_status: boolean; block: boolean };
  blocked: boolean;
  customer_orders: { total: number; completed: number; cancelled: number; first_at: string | null } | null;
  history: OrderHistoryEntry[];
};

export type BlockedCustomer = {
  phone: string;
  reason: string | null;
  created_at: string;
  created_by: string | null;
};

export type StatsScope = 'full' | 'products';

export type StatsProduct = {
  product_id: string | null;
  name: LocalizedText;
  quantity: number;
  orders: number;
  /** absent in the 'products' scope (no money) */
  sales?: number;
};

export type DashboardStats = {
  scope: StatsScope;
  from: string;
  to: string;
  timezone: string;
  currency: string;
  top_products: StatsProduct[];
  /** the rest is present in the 'full' scope only */
  orders?: {
    placed: number;
    confirmed: number;
    completed: number;
    cancelled: number;
    auto_cancelled: number;
    open: number;
    delivery: number;
    pickup: number;
    sales: number;
    average: number | null;
    by_status: Partial<Record<OrderStatus, number>>;
  };
  visits?: {
    visitors: number;
    menu_views: number;
    product_views: number;
    add_to_cart: number;
    checkout_visitors: number;
    whatsapp_opens: number;
  };
  sources?: { source: string; visitors: number }[];
  daily?: { day: string; visitors: number; placed: number; confirmed: number; sales: number }[];
};
