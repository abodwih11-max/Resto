-- Development seed: the default plan from the business plan (199 ILS setup + 39 ILS/month)
-- and platform settings. Production plans are managed from the admin dashboard.

insert into public.subscription_plans (code, name, setup_fee, monthly_price, trial_days, overdue_days, grace_days, is_public)
values ('basic', '{"ar": "الباقة الأساسية", "he": "חבילה בסיסית", "en": "Basic"}', 199, 39, 0, 3, 7, true)
on conflict (code) do nothing;

-- Tax rate is a setting, decided with the accountant before launch.
insert into public.platform_settings (key, value)
values ('tax_rate', '0'::jsonb)
on conflict (key) do nothing;
