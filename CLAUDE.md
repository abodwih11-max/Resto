# Resto — instructions for AI coding sessions

Multi-tenant restaurant menu and WhatsApp ordering SaaS. Stack: Next.js 16 (App Router) on Vercel,
Supabase (Postgres, Auth, Storage, Realtime, Cron), TypeScript. UI languages: Arabic, Hebrew (RTL),
English. The owner of this repo is not a developer: explain results in plain Arabic.

Next.js 16 differs from older versions (`proxy.ts` instead of middleware, async `cookies()` /
`headers()` / `params`, no `next lint`). Read the bundled docs in `node_modules/next/dist/docs/`
before using an API you are unsure of.

Source of truth: `docs/PLAN.md` (product plan), `docs/database.md` (data and security model),
`supabase/migrations/` (the schema itself).

## Non-negotiable rules

1. Every table in `public` has RLS enabled and explicit grants. `anon` gets NO table privilege;
   visitors reach data only through `get_storefront` and `get_order_confirmation`.
2. Every tenant table carries `restaurant_id NOT NULL`; branch-scoped tables also carry `branch_id`.
   Children reference parents with composite foreign keys `(id, restaurant_id)` and get the
   `forbid_tenant_change` trigger. `supabase/tests/00_meta.test.sql` enforces this.
3. Permissions go through `private.restaurant_ids_with`, `private.restaurant_ids_any_scope_with`,
   `private.branch_ids_with` and `private.is_platform_admin()` (admin requires JWT aal2 / MFA).
   Restaurant-level data needs a restaurant-wide membership; branch data needs that branch.
4. Prices and totals are computed only in the database (`place_order`). Never trust a price,
   discount or total from the client. Orders keep snapshots and are frozen by triggers.
5. `payments`, `billing_events`, `order_status_history`, `admin_audit_logs`, `design_versions`,
   `ai_usage` are append-only. Corrections are new rows (reversals), never edits.
6. Every `security definer` function sets `search_path = ''`, checks permissions itself, and has
   explicit EXECUTE grants (functions start revoked from PUBLIC).
7. The service-role key is server-only and used only for: `place_order` (after the server's bot
   and rate checks in `POST /api/v1/orders`), visitor statistics (`record_storefront_events`, after
   `POST /api/v1/events` hashed the visit and the address), rate limits (`consume_rate_limit`), cron jobs,
   webhooks, login support (`resolve_login_email`), auth user management (Auth admin API, after
   `admin_authorize_account_action` approved it with the admin's own session), the email sender
   (`lib/notifications/send-now.ts`: `notifications_claim` / `notifications_finish`, run by
   `GET /api/cron/notifications` behind `CRON_SECRET` and through `after()` once an admin billing
   action or a support request succeeded), the AI worker.
   It lives in `lib/db/server.ts` (`createServiceSupabase`) and nowhere else. Restaurant pages
   read with `createVisitorSupabase` (publishable key, no session, no cookies).
8. No hardcoded business data in the app: everything comes from the database.
9. Migrations already pushed are never edited; add a new migration.
10. Authorization in the app comes from the database, never from cookies: pages call
    `requireUser` / `requireAdmin` / `requireMember` (`lib/auth/context.ts`), and every Server
    Action checks again (`currentAdmin()`), because an action is a public endpoint.
11. Screens never query Supabase directly: they call `lib/services/*`, which call RPCs or
    RLS-protected tables with the user's own session. External providers sit behind adapters in
    `lib/integrations/*` (e.g. `AuthAdmin`) so services can be tested with fakes.
12. Every visible string lives in `messages/{ar,he,en}.json`; `ar` is the reference catalogue and a
    unit test requires the other two to have exactly the same keys. Errors shown to people are keys
    from `lib/errors.ts`, never raw database or Auth messages (visitors ordering get
    `ORDER_ERROR_KEYS`, worded for customers under `storefront.errors`). Client components avoid
    ICU number formatting (`#`, `{n, number}`): pass digits as strings (`shown`), because browsers'
    Arabic number format may differ from the server's and break hydration.
13. Layout works in both directions: use logical utilities (`ms-`, `pe-`, `start-`, `text-start`);
    ESLint rejects `ml-`/`pr-`/`left-`/`text-right`. Values that are always left-to-right (links,
    emails, phone numbers, codes) get `dir="ltr"`, the `.ltr` class, or `isolateLtr()` inside a
    sentence. Every page must fit a phone screen without sideways scrolling (the e2e tests check).
14. Photos are never stored as sent: Server Actions hand the bytes to `lib/services/images.ts`
    (sharp: upright, resized, WebP, metadata stripped, plus a 480 px copy of product photos), which
    stores them with the user's own session under `<restaurant_id>/products/` or
    `<restaurant_id>/branding/` in the public `media` bucket. Storage policies
    (`private.can_write_media`) and the database's path checks enforce the folder. Every upload
    gets a new file name, because files are cached for a year.
15. Restaurant dashboard writes go through the owner RPCs of `*_owner_dashboard.sql` (one call per
    form, atomic), never through table writes, so a phone app can reuse them. Every change visitors
    can see calls `storefrontChanged(restaurantId)` (`lib/cache.ts`): restaurant pages are cached
    (`lib/services/storefront.ts`, tags `storefront:<id>` and `storefront-link:<slug>`) and are
    otherwise only rebuilt every 5 minutes. Admin changes of a link also call
    `storefrontLinkChanged(slug)`. A write that skips these (a direct RPC, a database job) shows on
    the page within 5 minutes; orders are checked by `place_order` regardless.
16. Server Components must not call functions exported from a `'use client'` module (on the server
    they are references, and the page fails at run time); put shared helpers in `lib/`.
17. Restaurant pages never read cookies, headers or `searchParams` (that would make every visit run
    a function). The language is in the address (`/abu-ali/en`), rewritten by `next.config.ts`
    (fallback rewrites) to `app/(storefront)/r/<locale or _>/<slug>/...`; `r` is a reserved
    restaurant link and `private.is_reserved_menu_slug` keeps section links clear of the page's own
    words (`ar`, `he`, `en`, `order`, ...). Per-visitor state (cart, language choice, remembered
    details) lives in the browser (`lib/storefront/memory.ts`).
18. Subscription states follow from dates (`private.due_status`); only the daily job
    (`private.billing_daily`) moves them forward, and payments, reversals and new delays settle
    them through the same rule. Emails are rows of `notification_logs` queued by the database
    (the trigger on `billing_events`, the daily job, `support_open_ticket`), each with a unique
    `dedup_key`; the app never sends a billing email by itself, it only drains the queue
    (`lib/services/notifications.ts`) with a `Mailer` from `lib/integrations/mailer.ts` (Resend, or
    `MAIL_TRANSPORT=log` in tests). Texts come from `emails.*` in the message catalogues.
    Payment proofs go through `lib/services/billing.ts` (images re-encoded to WebP, PDFs checked)
    into the private `billing` bucket under `<restaurant_id>/payments/`, read and written with the
    admin's own session; they are never public and are served by the admin proof route only.

## Commands

```bash
npm run test:db       # fresh PostgreSQL + all migrations + all SQL tests (scripts/test-db.sh)
npm run lint          # ESLint (Next.js rules + the RTL rule)
npm run typecheck     # tsc --noEmit
npm test              # Vitest unit tests (tests/unit)
npm run build         # production build (needs the NEXT_PUBLIC_ variables, see .env.example)
npm run e2e:local     # Playwright journeys WITHOUT Docker: throwaway PostgreSQL + the fake
                      # Supabase in tests/support/fake-supabase.ts + a production build
npm run e2e           # Playwright against a running real Supabase (`supabase start`), as in CI
```

All of these must stay green. Add tests with every feature: a new table needs isolation tests; a
new RPC needs permission and validation tests; a new screen or journey needs a Playwright test on
the phone and desktop projects.

`tests/support/fake-supabase.ts` imitates only the Supabase Auth endpoints, REST shapes and Storage
calls (upload, remove, public and signed-in download) that supabase-js uses; the SQL, RLS, storage policies and
RPCs underneath are the real ones. If the app starts using
another Auth endpoint or a PostgREST feature (embedded selects, filters other than `eq`), extend
the fake, and rely on the CI e2e job (real Supabase) as the final word.

## Error codes raised by the database

| SQLSTATE | Meaning |
| --- | --- |
| RO001 | order validation (message = key such as BELOW_MINIMUM, detail = json) |
| RO002 / RO003 | invalid order transition / stale status (concurrent edit) |
| RS001 | invalid subscription transition |
| RB001 | billing validation (OVERPAYMENT, REASON_REQUIRED, ...) |
| RV001 | input validation of admin, account and restaurant-dashboard functions (message = key such as SLUG_TAKEN, detail = json `{"field", "errors": [{"field", "key"}]}`) |
| RA001 / RF001 / RT001 | append-only / frozen record / tenant reassignment |
| 42501 | not allowed |

## Web app layout

```text
app/(platform)/      platform pages, own root layout (language from cookie/profile):
                     login, forgot-password, reset-password, mfa, auth/confirm, admin/*, dashboard/*
app/(platform)/admin/
                     the platform admin: restaurants (list, new, profile, [id]/billing with the
                     payment proof route), plans, finance, support requests, settings (tax rate,
                     payment instructions, alerts address)
app/(platform)/dashboard/[restaurantId]/
                     one restaurant's dashboard: overview, orders (board, order page, blocked
                     numbers, orders/version polled by the board), menu, addons, branding, hours,
                     delivery, stats, qr (+ qr/png), billing (subscription and invoices), help (FAQ
                     and support requests), settings (+ Server Actions next to the pages)
app/(storefront)/r/[locale]/[slug]/
                     restaurant pages, own root layout (language and branding from the address):
                     [[...path]] menu / section / product (cached), order/[token] confirmation
                     (dynamic), share.jpg, app-icon.png, sitemap.xml
app/api/v1/orders    POST: places an order (bot and rate checks, then place_order); the phone app
                     will use it too. GET orders/<token>: the order's status (confirmation page)
app/api/v1/events    POST: visitor events of restaurant pages (sendBeacon), for statistics
app/api/cron/notifications
                     GET: sends the queued emails (Vercel Cron in vercel.json, `Authorization:
                     Bearer CRON_SECRET`)
app/robots.ts        search engines: restaurant pages yes, platform pages no
proxy.ts             session refresh + sign-in redirect for /admin and /dashboard only (restaurant
                     pages never run it)
lib/auth/            session context and guards, post-login routing
lib/services/        business operations (restaurants, accounts, auth, rate limits, menu, branding,
                     branch, images, storefront loader, orders, share images, order board,
                     statistics, visitor events, billing and payment proofs, email sending, support)
lib/storefront/      restaurant page logic, safe in the browser: addresses, view model, cart,
                     opening hours and status, theme, SEO and sitemap, browser memory, visit events
lib/orders/          checkout rules, the order request (Zod), the WhatsApp message and link, the
                     orders board's rules (next steps, cancel reasons)
lib/stats/           the statistics period (presets, days in the restaurant's time zone)
lib/billing.ts       billing event keys, the owner's subscription banner, money text, finance periods
lib/notifications/   email rendering (templates, recipients' language) and the send-now helper
lib/integrations/    adapters to external providers (Supabase Auth admin API, media storage,
                     payment proofs storage, the mailer)
lib/owner/           dashboard page loaders (cached per request), addresses, form state, QR codes
lib/media.ts         bucket name, public file addresses (safe in the browser)
lib/validation/      input rules shared by forms and services (Zod + small helpers)
lib/i18n/            languages, direction, regional formatting
lib/db/              Supabase clients and the shapes returned by the database functions
messages/            interface texts in ar / he / en
```

## Workflow

One branch and one pull request per milestone (see the roadmap in `docs/PLAN.md`). CI must be
green before merging. Commit messages in English; explanations to the owner in Arabic.
