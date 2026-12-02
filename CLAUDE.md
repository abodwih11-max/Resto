# Resto — instructions for AI coding sessions

Multi-tenant restaurant menu and WhatsApp ordering SaaS. Stack: Next.js (App Router) on Vercel,
Supabase (Postgres, Auth, Storage, Realtime, Cron), TypeScript. UI languages: Arabic, Hebrew (RTL),
English. The owner of this repo is not a developer: explain results in plain Arabic.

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
   and rate checks), cron jobs, webhooks, auth user management, the AI worker.
8. No hardcoded business data in the app: everything comes from the database.
9. Migrations already pushed are never edited; add a new migration.

## Commands

```bash
scripts/test-db.sh    # fresh PostgreSQL + all migrations + all SQL tests (must stay green)
```

Run it before every commit that touches `supabase/`. Add tests with every feature: a new table
needs isolation tests; a new RPC needs permission and validation tests.

## Error codes raised by the database

| SQLSTATE | Meaning |
| --- | --- |
| RO001 | order validation (message = key such as BELOW_MINIMUM, detail = json) |
| RO002 / RO003 | invalid order transition / stale status (concurrent edit) |
| RS001 | invalid subscription transition |
| RB001 | billing validation (OVERPAYMENT, REASON_REQUIRED, ...) |
| RA001 / RF001 / RT001 | append-only / frozen record / tenant reassignment |
| 42501 | not allowed |

## Workflow

One branch and one pull request per milestone (see the roadmap in `docs/PLAN.md`). CI must be
green before merging. Commit messages in English; explanations to the owner in Arabic.
