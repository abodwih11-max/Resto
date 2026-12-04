-- Milestone 7: billing in daily use. Subscription terms, invoices for a period, payments with
-- proofs, reversals that take back the paid time, the daily job (renewal invoices, the overdue
-- steps, reminders), the email queue, plans, settings, the finance report, the owner's view.
-- Fixtures: restaurants A and B are active, paid from 10 days ago to 20 days ahead, 39/month,
-- 3 overdue days then 7 grace days.

create temp table ids (name text primary key, id uuid) on commit drop;
grant select, insert on ids to authenticated, service_role, anon;

------------------------------------------------------------------------------
-- Only a platform admin with MFA runs billing
------------------------------------------------------------------------------
select tests.as_user(tests.id('owner_a'));
select tests.throws(format('select public.admin_get_billing(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'an owner cannot open the admin billing page');
select tests.throws(format('select public.admin_issue_period_invoice(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'nor issue an invoice');
select tests.throws(format($$select public.admin_update_subscription(%L, '{"monthly_price": 1}')$$, tests.id('rest_a')),
  '42501', 'FORBIDDEN', 'nor change the price of its subscription');
select tests.throws('select public.admin_finance_report(current_date - 30, current_date)', '42501', 'FORBIDDEN',
  'nor read the finance report');
select tests.throws($$select public.admin_save_plan('{"code": "cheap"}')$$, '42501', 'FORBIDDEN', 'nor create plans');
select tests.throws($$select public.admin_save_billing_settings('{"tax_rate": 0}')$$, '42501', 'FORBIDDEN',
  'nor change the tax rate');
select tests.throws($$select public.admin_add_expense('{"month": "2026-12", "category": "x", "amount": 1}')$$,
  '42501', 'FORBIDDEN', 'nor record platform expenses');
select tests.throws('select public.notifications_claim(5)', '42501', null, 'nor take emails from the queue');
select tests.as_user(tests.id('admin'), 'aal1');
select tests.throws(format('select public.admin_get_billing(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'an admin without MFA cannot open it either');
select tests.throws('select public.notifications_claim(5)', '42501', null, 'admins do not send emails themselves');
select tests.as_anon();
select tests.throws(format('select public.dashboard_get_billing(%L)', tests.id('rest_a')), '42501', null,
  'visitors cannot read billing');

------------------------------------------------------------------------------
-- Billing settings and who receives billing emails
------------------------------------------------------------------------------
select tests.as_superuser();
select tests.eq((select array_agg(email || ' ' || audience order by audience desc, email)
                 from private.billing_recipients(tests.id('rest_a'), true)),
  array['owner.a@test.local owner', 'admin@test.local admin'],
  'without a billing address, every platform admin gets the admin copies');
select tests.eq((select array_agg(email) from private.billing_recipients(tests.id('rest_a'), false)),
  array['owner.a@test.local'], 'an email for the owner only goes to the owners');

select tests.as_user(tests.id('admin'), 'aal2');
select tests.throws($$select public.admin_save_billing_settings('{"tax_rate": 0.6}')$$, 'RV001', 'INVALID_NUMBER',
  'a tax rate above 50% is refused');
select tests.throws($$select public.admin_save_billing_settings('{"tax_rate": "0.18", "admin_email": "billing at resto"}')$$,
  'RV001', 'INVALID_EMAIL', 'so is a wrong email address');
select tests.lives($$select public.admin_save_billing_settings('{"tax_rate": 0.18, "admin_email": " Alerts@Resto.test ",
  "payment_instructions": {"ar": "حوالة إلى حساب 12-345", "en": "Transfer to account 12-345", "fr": "x"}}')$$,
  'the admin saves the tax rate, the payment instructions and the billing address');
select tests.eq(public.admin_get_billing_settings(),
  '{"tax_rate": 0.18, "admin_email": "alerts@resto.test",
    "payment_instructions": {"ar": "حوالة إلى حساب 12-345", "en": "Transfer to account 12-345"}}'::jsonb,
  'the settings read back cleaned (the address in lower case, unknown languages dropped)');
select tests.as_superuser();
select tests.eq((select array_agg(email || ' ' || audience order by audience desc, email)
                 from private.billing_recipients(tests.id('rest_a'), true)),
  array['owner.a@test.local owner', 'alerts@resto.test admin'], 'with a billing address, the admin copies go there');

------------------------------------------------------------------------------
-- Plans
------------------------------------------------------------------------------
select tests.as_user(tests.id('admin'), 'aal2');
select tests.eq((select (x ->> 'subscriptions')::int from jsonb_array_elements(public.admin_plans_overview()) x
                 where x ->> 'code' = 'basic'), 2, 'the plan list counts the restaurants on each plan');
select tests.throws($$select public.admin_save_plan('{"code": "Pro Plan", "name": {"ar": "احترافية"}, "setup_fee": 0,
  "monthly_price": 79, "trial_days": 0, "overdue_days": 3, "grace_days": 7, "ai_monthly_limit_usd": 5}')$$,
  'RV001', 'INVALID_SLUG', 'a plan code is a short link-like word');
select tests.throws($$select public.admin_save_plan('{"code": "pro", "name": {"en": "Pro"}, "setup_fee": 0,
  "monthly_price": 79, "trial_days": 0, "overdue_days": 3, "grace_days": 7, "ai_monthly_limit_usd": 5}')$$,
  'RV001', 'DEFAULT_TEXT_REQUIRED', 'a plan needs an Arabic name');
select tests.throws($$select public.admin_save_plan('{"code": "pro", "name": {"ar": "احترافية"}, "setup_fee": 0,
  "monthly_price": -1, "trial_days": 0, "overdue_days": 3, "grace_days": 7, "ai_monthly_limit_usd": 5}')$$,
  'RV001', 'INVALID_PRICE', 'a price cannot be negative');
select tests.throws($$select public.admin_save_plan('{"code": "pro", "name": {"ar": "احترافية"}, "setup_fee": 0,
  "monthly_price": 79, "trial_days": 91, "overdue_days": 3, "grace_days": 7, "ai_monthly_limit_usd": 5}')$$,
  'RV001', 'INVALID_NUMBER', 'a trial lasts at most 90 days');
insert into ids select 'pro', public.admin_save_plan('{"code": "pro", "name": {"ar": "الباقة الاحترافية", "en": "Pro"},
  "setup_fee": 299, "monthly_price": 79, "yearly_price": 790, "trial_days": 14, "overdue_days": 5, "grace_days": 10,
  "ai_monthly_limit_usd": 10, "is_public": true}');
select tests.throws($$select public.admin_save_plan('{"code": "PRO", "name": {"ar": "مكررة"}, "setup_fee": 0,
  "monthly_price": 1, "trial_days": 0, "overdue_days": 3, "grace_days": 7, "ai_monthly_limit_usd": 5}')$$,
  'RV001', 'PLAN_CODE_TAKEN', 'plan codes are unique');
select tests.lives(format('select public.admin_save_plan(%L)', jsonb_build_object(
  'id', (select id from public.subscription_plans where code = 'basic'), 'name', '{"ar": "الباقة الأساسية"}'::jsonb,
  'setup_fee', 199, 'monthly_price', 45, 'trial_days', 0, 'overdue_days', 3, 'grace_days', 7,
  'ai_monthly_limit_usd', 5)), 'the basic plan gets a new price');
select tests.lives(format('select public.admin_save_plan(%L)', jsonb_build_object(
  'id', (select id from ids where name = 'pro'), 'name', '{"ar": "الباقة الاحترافية"}'::jsonb, 'setup_fee', 299,
  'monthly_price', 79, 'yearly_price', 790, 'trial_days', 14, 'overdue_days', 5, 'grace_days', 10,
  'ai_monthly_limit_usd', 10, 'is_active', false)), 'the pro plan is withdrawn');
select tests.throws(format($$select public.admin_update_subscription(%L, '{"plan_code": "pro"}')$$, tests.id('rest_b')),
  'RV001', 'PLAN_NOT_FOUND', 'a plan that is no longer offered cannot be chosen');
select tests.throws($$select public.admin_save_plan('{"id": "00000000-0000-0000-0000-000000000000", "name": {"ar": "x"}}')$$,
  'RB001', 'PLAN_NOT_FOUND', 'an unknown plan cannot be edited');
select tests.as_superuser();
select tests.eq((select monthly_price from public.subscriptions where restaurant_id = tests.id('rest_b')), 39.00,
  'a new plan price leaves existing subscriptions as they are');

------------------------------------------------------------------------------
-- Each subscription's own terms
------------------------------------------------------------------------------
select tests.as_user(tests.id('admin'), 'aal2');
select tests.throws(format($$select public.admin_update_subscription(%L, '{"discount_percent": 150}')$$, tests.id('rest_a')),
  'RV001', 'INVALID_DISCOUNT', 'a discount above 100% is refused');
select tests.throws(format($$select public.admin_update_subscription(%L, '{"discount_percent": 10, "discount_amount": 5}')$$,
  tests.id('rest_a')), 'RV001', 'ONE_DISCOUNT_ONLY', 'a percent and an amount cannot be combined');
select tests.throws(format($$select public.admin_update_subscription(%L, '{"billing_cycle": "yearly"}')$$, tests.id('rest_a')),
  'RV001', 'YEARLY_PRICE_MISSING', 'a yearly cycle needs a yearly price');
select tests.throws(format($$select public.admin_update_subscription(%L, '{"grace_days": 61}')$$, tests.id('rest_a')),
  'RV001', 'INVALID_NUMBER', 'grace lasts at most 60 days');
select tests.throws(format($$select public.admin_update_subscription(%L, '{"plan_code": "gold"}')$$, tests.id('rest_a')),
  'RV001', 'PLAN_NOT_FOUND', 'an unknown plan is refused');
select tests.lives(format('select public.admin_update_subscription(%L, %L)', tests.id('rest_a'),
  jsonb_build_object('monthly_price', 49, 'discount_percent', 10, 'discount_ends_on', current_date + 40)),
  'restaurant A gets its own price and 10% off for 40 days');
select tests.lives(format($$select public.admin_update_subscription(%L, '{"monthly_price": "49"}')$$, tests.id('rest_a')),
  'saving the same terms again');
select tests.lives(format('select public.admin_update_subscription(%L, %L)', tests.id('rest_b'),
  jsonb_build_object('setup_fee', 100, 'discount_amount', 10, 'discount_ends_on', current_date + 5)),
  'restaurant B pays a setup fee and gets 10 shekels off the periods starting within 5 days');
select tests.as_superuser();
select tests.eq((select monthly_price || ' -' || discount_percent || '% until ' || discount_ends_on
                 from public.subscriptions where restaurant_id = tests.id('rest_a')),
  '49.00 -10.00% until ' || (current_date + 40), 'the terms are stored');
select tests.eq((select count(*)::int from public.billing_events where restaurant_id = tests.id('rest_a')
                 and event = 'terms_changed'), 1, 'a change is one billing event; saving the same terms adds none');
select tests.ok((select (data -> 'before' ->> 'monthly_price')::numeric = 39 and (data -> 'after' ->> 'monthly_price')::numeric = 49
                        and not (data -> 'after' ? 'grace_days')
                 from public.billing_events where restaurant_id = tests.id('rest_a') and event = 'terms_changed'),
  'the event keeps the changed values before and after');

------------------------------------------------------------------------------
-- Invoices for a period, from the subscription's terms
------------------------------------------------------------------------------
select tests.as_user(tests.id('admin'), 'aal2');
insert into ids select 'inv_a1', public.admin_issue_period_invoice(tests.id('rest_a'));
select tests.as_superuser();
select tests.eq((select period_start || ' .. ' || period_end from public.invoices where id = (select id from ids where name = 'inv_a1')),
  (current_date + 21) || ' .. ' || (((current_date + 21) + interval '1 month')::date - 1),
  'the next period starts the day after the paid time and lasts a month');
select tests.eq((select subtotal || ' - ' || discount || ' + ' || tax_amount || ' = ' || total
                 from public.invoices where id = (select id from ids where name = 'inv_a1')),
  '49.00 - 4.90 + 7.94 = 52.04', 'price, discount and tax (18%) come from the subscription and the settings');
select tests.eq((select due_date from public.invoices where id = (select id from ids where name = 'inv_a1')),
  current_date + 21, 'due on the first day of the period');
select tests.eq((select array_agg(kind) from public.invoice_items where invoice_id = (select id from ids where name = 'inv_a1')),
  array['subscription'], 'no setup fee when the subscription has none');

select tests.as_user(tests.id('admin'), 'aal2');
select tests.throws(format('select public.admin_issue_period_invoice(%L)', tests.id('rest_a')), 'RB001', 'INVOICE_EXISTS',
  'the same period cannot be invoiced twice');
select tests.throws(format($$select public.admin_issue_period_invoice(%L, '{"period_start": "2026-13-40"}')$$, tests.id('rest_a')),
  'RV001', 'INVALID_DATE', 'a wrong date is refused');
insert into ids select 'inv_b1', public.admin_issue_period_invoice(tests.id('rest_b'));
insert into ids select 'inv_b_today', public.admin_issue_period_invoice(tests.id('rest_b'),
  jsonb_build_object('period_start', current_date));
select tests.as_superuser();
select tests.eq((select array_agg(it.kind || ' ' || it.amount order by it.kind <> 'setup_fee')
                 from public.invoice_items it where it.invoice_id = (select id from ids where name = 'inv_b1')),
  array['setup_fee 100.00', 'subscription 39.00'], 'the first invoice carries the setup fee');
select tests.eq((select discount || ' / ' || total from public.invoices where id = (select id from ids where name = 'inv_b1')),
  '0.00 / 164.02', 'no discount for a period starting after the discount ends');
select tests.eq((select array_agg(kind) from public.invoice_items where invoice_id = (select id from ids where name = 'inv_b_today')),
  array['subscription'], 'the setup fee is invoiced only once');
select tests.eq((select discount || ' / ' || total from public.invoices where id = (select id from ids where name = 'inv_b_today')),
  '10.00 / 34.22', 'a discount by amount for a period starting while it lasts');
select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_void_invoice((select id from ids where name = 'inv_b_today'), 'issued by mistake');

------------------------------------------------------------------------------
-- Payments: validation, partial and full payment, proofs
------------------------------------------------------------------------------
select tests.throws(format($$select public.admin_record_payment(%L, 0, 'cash')$$, (select id from ids where name = 'inv_a1')),
  'RB001', 'INVALID_AMOUNT', 'a payment is more than zero');
select tests.throws(format($$select public.admin_record_payment(%L, 10.555, 'cash')$$, (select id from ids where name = 'inv_a1')),
  'RB001', 'INVALID_AMOUNT', 'with at most two decimals');
select tests.throws(format($$select public.admin_record_payment(%L, 10, 'bitcoin')$$, (select id from ids where name = 'inv_a1')),
  'RB001', 'INVALID_METHOD', 'by a known method');
select tests.throws(format($$select public.admin_record_payment(%L, 10, 'cash', now() + interval '3 days')$$,
  (select id from ids where name = 'inv_a1')), 'RB001', 'INVALID_DATE', 'and not in the future');
select tests.throws(format($$select public.admin_record_payment(%L, 10, 'cash', now(), %L)$$,
  (select id from ids where name = 'inv_a1'), repeat('x', 121)), 'RB001', 'TEXT_TOO_LONG', 'a long reference is refused');
select tests.throws(format($$select public.admin_record_payment(%L, 10, 'cash', now(), null, null, %L)$$,
  (select id from ids where name = 'inv_a1'), tests.id('rest_b')::text || '/payments/proof-0001.webp'),
  'RB001', 'INVALID_PROOF', 'a proof must be in the restaurant''s own folder');
select tests.throws(format($$select public.admin_record_payment(%L, 10, 'cash')$$, (select id from ids where name = 'inv_b_today')),
  'RB001', 'INVOICE_NOT_PAYABLE', 'a void invoice cannot be paid');

insert into ids select 'pay_a1', public.admin_record_payment((select id from ids where name = 'inv_a1'), 20, 'bank_transfer',
  now(), ' TRX-1 ', null, tests.id('rest_a')::text || '/payments/proof-0001.webp');
select tests.as_superuser();
select tests.eq((select reference from public.payments where id = (select id from ids where name = 'pay_a1')), 'TRX-1',
  'the reference is stored trimmed');
select tests.eq((select event || ' ' || to_status || ' ' || (data ->> 'outstanding')
                 from public.billing_events where restaurant_id = tests.id('rest_a') order by id desc limit 1),
  'payment_partial active 32.04', 'a partial payment is a billing event with what is still owed');
select tests.eq((select array_agg(recipient) from public.notification_logs
                 where restaurant_id = tests.id('rest_a') and template = 'payment_received'),
  array['owner.a@test.local'], 'the owner hears about the payment (the admins recorded it themselves)');

select tests.as_user(tests.id('admin'), 'aal2');
insert into ids select 'pay_a2', public.admin_record_payment((select id from ids where name = 'inv_a1'), 32.04, 'cash');
select tests.as_superuser();
select tests.eq((select status from public.invoices where id = (select id from ids where name = 'inv_a1')), 'paid',
  'the invoice is paid');
select tests.eq((select current_period_end from public.subscriptions where restaurant_id = tests.id('rest_a')),
  (select period_end from public.invoices where id = (select id from ids where name = 'inv_a1')),
  'the paid time reaches the end of the paid invoice');
select tests.eq((select event || ' ' || from_status || ' -> ' || to_status
                 from public.billing_events where restaurant_id = tests.id('rest_a') order by id desc limit 1),
  'payment_received active -> active', 'an active restaurant stays active');
select tests.eq((select count(*)::int from public.notification_logs
                 where restaurant_id = tests.id('rest_a') and template = 'payment_received'), 2, 'one email per payment');

-- The finance report so far: A paid 52.04; B owes its first invoice and renews within 30 days
select tests.as_user(tests.id('admin'), 'aal2');
create temp table fin1 on commit drop as select public.admin_finance_report(current_date - 2, current_date + 2) as r;
select tests.as_superuser();
select tests.eq((select r -> 'revenue' from fin1),
  '{"net": 52.04, "payments": 2, "reversed": 0, "restaurants": 1, "per_restaurant": 52.04}'::jsonb,
  'money received in the period, and on average from each paying restaurant');
select tests.eq((select r -> 'receivables' from fin1), '{"invoices": 1, "outstanding": 164.02, "overdue": 0}'::jsonb,
  'what is still owed (void invoices are not)');
select tests.eq((select r -> 'renewals' from fin1), '{"count": 1, "amount": 46.02}'::jsonb,
  'renewals in the next 30 days with the expected amount (with tax, without the ended discount)');
select tests.eq((select r -> 'subscriptions' from fin1), '{"active": 2}'::jsonb, 'subscriptions by state');

------------------------------------------------------------------------------
-- A suspended restaurant pays and comes back; reversals take back the paid time
------------------------------------------------------------------------------
update public.subscriptions set current_period_start = current_date - 50, current_period_end = current_date - 20
  where restaurant_id = tests.id('rest_b');
select tests.eq(private.evaluate_subscription((select id from public.subscriptions where restaurant_id = tests.id('rest_b')),
  current_date), 'suspended', 'twenty days after the paid time (3 + 7 days of delay): suspended');
select tests.eq((select overdue_since from public.subscriptions where restaurant_id = tests.id('rest_b')), current_date - 19,
  'overdue since the day after the paid time');
select tests.eq((select array_agg(recipient order by recipient) from public.notification_logs
                 where restaurant_id = tests.id('rest_b') and template = 'suspended'),
  array['alerts@resto.test', 'owner.b@test.local'], 'the owner and the billing address hear about the suspension');
select tests.eq((select payload ->> 'audience' from public.notification_logs
                 where restaurant_id = tests.id('rest_b') and template = 'suspended' and recipient = 'alerts@resto.test'),
  'admin', 'the admin copy is marked as such');

select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_void_invoice((select id from ids where name = 'inv_b1'), 'the restaurant was suspended: a new period from today');
insert into ids select 'inv_b2', public.admin_issue_period_invoice(tests.id('rest_b'));
select tests.as_superuser();
select tests.eq((select period_start || ' ' || total from public.invoices where id = (select id from ids where name = 'inv_b2')),
  current_date || ' 152.22', 'a suspended restaurant''s new period starts today (setup fee again: the first was voided)');

select tests.as_user(tests.id('admin'), 'aal2');
insert into ids select 'pay_b2', public.admin_record_payment((select id from ids where name = 'inv_b2'), 152.22, 'cash');
select tests.as_superuser();
select tests.eq((select status || ' until ' || current_period_end from public.subscriptions where restaurant_id = tests.id('rest_b')),
  'active until ' || ((current_date + interval '1 month')::date - 1), 'payment brings the restaurant back at once');
select tests.eq(private.restaurant_public_mode(tests.id('rest_b')), 'live', 'its page is live again');
select tests.eq((select array_agg(recipient order by recipient) from public.notification_logs
                 where restaurant_id = tests.id('rest_b') and template = 'reactivated'),
  array['alerts@resto.test', 'owner.b@test.local'], 'everyone hears that it is back');
select tests.eq((select array_agg(distinct status || ' ' || error) from public.notification_logs
                 where restaurant_id = tests.id('rest_b') and template = 'suspended'),
  array['cancelled superseded'], 'the suspension emails not sent yet are dropped');

select tests.as_user(tests.id('admin'), 'aal2');
insert into ids select 'inv_b3', public.admin_issue_period_invoice(tests.id('rest_b'));
insert into ids select 'pay_b3', public.admin_record_payment((select id from ids where name = 'inv_b3'), 46.02, 'card');
select tests.as_superuser();
select tests.eq((select current_period_end from public.subscriptions where restaurant_id = tests.id('rest_b')),
  ((current_date + interval '1 month')::date + interval '1 month')::date - 1, 'the next month is paid in advance');

select tests.as_user(tests.id('admin'), 'aal2');
select tests.throws(format($$select public.admin_reverse_payment(%L, '  ')$$, (select id from ids where name = 'pay_b3')),
  'RB001', 'REASON_REQUIRED', 'a reversal needs a reason');
select public.admin_reverse_payment((select id from ids where name = 'pay_b3'), 'the card payment was disputed');
select tests.as_superuser();
select tests.eq((select status || ' until ' || current_period_end from public.subscriptions where restaurant_id = tests.id('rest_b')),
  'active until ' || ((current_date + interval '1 month')::date - 1),
  'a reversed payment takes back the time it paid for; the earlier paid month remains');
select tests.eq((select event || ' ' || from_status || ' -> ' || to_status
                 from public.billing_events where restaurant_id = tests.id('rest_b') order by id desc limit 1),
  'payment_reversed active -> active', 'the reversal is a billing event');
select tests.eq((select array_agg(recipient order by recipient) from public.notification_logs
                 where restaurant_id = tests.id('rest_b') and template = 'payment_reversed'),
  array['alerts@resto.test', 'owner.b@test.local'], 'the owner and the billing address hear about it');

select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_reverse_payment((select id from ids where name = 'pay_b2'), 'the cash was counterfeit');
select tests.as_superuser();
select tests.eq((select status || ' ' || coalesce(current_period_end::text, 'no paid time')
                 from public.subscriptions where restaurant_id = tests.id('rest_b')),
  'pending_payment no paid time', 'with no paid invoice left, the restaurant was never paid for');
select tests.eq(private.restaurant_public_mode(tests.id('rest_b')), 'demo', 'its page is a demonstration again');
select tests.eq((select count(*)::int from public.payments where restaurant_id = tests.id('rest_b')), 4,
  'the ledger keeps both payments and both reversals');

------------------------------------------------------------------------------
-- A trial, a payment taken back during the trial, and a free month
------------------------------------------------------------------------------
create temp table owner_d (id uuid) on commit drop;
insert into owner_d values (gen_random_uuid());
insert into auth.users (id, email) select id, 'Owner.D@Test.local' from owner_d;
grant select on owner_d to authenticated;
select tests.as_user(tests.id('admin'), 'aal2');
insert into ids select 'rest_d', public.admin_create_restaurant(jsonb_build_object(
  'slug', 'trial-diner', 'name', '{"ar": "مطعم التجربة"}'::jsonb, 'plan_code', 'basic', 'default_locale', 'he',
  'enabled_locales', '["he"]'::jsonb, 'whatsapp_e164', '+972521234500', 'owner_user_id', (select id from owner_d),
  'owner_name', 'דני'));
select public.admin_grant_trial((select id from ids where name = 'rest_d'), 14);
select tests.as_superuser();
select tests.eq((select recipient || ' ' || locale from public.notification_logs
                 where restaurant_id = (select id from ids where name = 'rest_d') and template = 'trial_started'),
  'owner.d@test.local he', 'the owner hears about the trial, in their language');

select tests.as_user(tests.id('admin'), 'aal2');
insert into ids select 'inv_d1', public.admin_issue_period_invoice((select id from ids where name = 'rest_d'));
select tests.as_superuser();
select tests.eq((select period_start || ' ' || total from public.invoices where id = (select id from ids where name = 'inv_d1')),
  (current_date + 14) || ' 287.92', 'the first period starts after the trial (setup 199 + the plan''s new price 45, with tax)');
select tests.as_user(tests.id('admin'), 'aal2');
insert into ids select 'pay_d1', public.admin_record_payment((select id from ids where name = 'inv_d1'), 287.92,
  'bank_transfer');
select tests.as_superuser();
select tests.eq((select status from public.subscriptions where id = (
  select id from public.subscriptions where restaurant_id = (select id from ids where name = 'rest_d'))), 'active',
  'paying during the trial makes the restaurant active');
select tests.eq((select template from public.notification_logs
                 where restaurant_id = (select id from ids where name = 'rest_d') and template like 'payment%'),
  'payment_received', 'a payment during the trial is a payment, not a return');

select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_reverse_payment((select id from ids where name = 'pay_d1'), 'transfer returned');
select tests.as_superuser();
select tests.eq((select status || ' until ' || trial_ends_on from public.subscriptions
                 where restaurant_id = (select id from ids where name = 'rest_d')),
  'trial until ' || (current_date + 13), 'with the payment taken back, the restaurant is in its trial again');

select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_void_invoice((select id from ids where name = 'inv_d1'), 'replaced by a free month');
select public.admin_update_subscription((select id from ids where name = 'rest_d'), '{"setup_fee": 0, "discount_percent": 100}');
create temp table d_mails on commit drop as
  select count(*) as n from public.notification_logs where restaurant_id = (select id from ids where name = 'rest_d');
insert into ids select 'inv_d2', public.admin_issue_period_invoice((select id from ids where name = 'rest_d'));
select tests.as_superuser();
select tests.eq((select status || ' ' || total from public.invoices where id = (select id from ids where name = 'inv_d2')),
  'paid 0.00', 'an invoice with nothing to pay is settled at once');
select tests.eq((select event || ' -> ' || to_status from public.billing_events
                 where restaurant_id = (select id from ids where name = 'rest_d') order by id desc limit 1),
  'free_period -> active', 'and the free month is paid time');
select tests.eq((select count(*) from public.notification_logs where restaurant_id = (select id from ids where name = 'rest_d')),
  (select n from d_mails), 'nobody gets a payment email for a free month');

------------------------------------------------------------------------------
-- The daily job: renewal invoice and reminder 7 days before the due day, then the steps
------------------------------------------------------------------------------
create temp table end_a on commit drop as
  select current_period_end as e from public.subscriptions where restaurant_id = tests.id('rest_a');
grant select on end_a to authenticated;
select private.billing_daily((select e from end_a) - 7);
select tests.eq((select count(*)::int from public.invoices
                 where restaurant_id = tests.id('rest_a') and period_start = (select e from end_a) + 1), 0,
  'eight days before the due day: no renewal invoice yet');
select tests.eq((select count(*)::int from public.notification_logs
                 where restaurant_id = tests.id('rest_a') and template = 'renewal_reminder'), 0, 'and no reminder');
select private.billing_daily((select e from end_a) - 6);
select tests.eq((select total || ' due ' || due_date || ' by ' || coalesce(created_by::text, 'the system')
                 from public.invoices where restaurant_id = tests.id('rest_a') and period_start = (select e from end_a) + 1),
  '57.82 due ' || ((select e from end_a) + 1) || ' by the system',
  'seven days before the due day the renewal invoice is issued (the discount has ended)');
select tests.eq((select (payload -> 'invoice' ->> 'total')::numeric from public.notification_logs
                 where restaurant_id = tests.id('rest_a') and template = 'renewal_reminder'), 57.82,
  'and the owner is reminded, with the amount');
select private.billing_daily((select e from end_a) - 6);
select private.billing_daily((select e from end_a) - 5);
select tests.eq((select count(*)::int from public.invoices
                 where restaurant_id = tests.id('rest_a') and period_start = (select e from end_a) + 1)
                || ' ' || (select count(*) from public.notification_logs
                           where restaurant_id = tests.id('rest_a') and template = 'renewal_reminder'),
  '1 1', 'running the job again issues nothing twice');

select private.billing_daily((select e from end_a));
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'active',
  'on the last paid day the restaurant is active');
select private.billing_daily((select e from end_a) + 1);
select tests.eq((select status || ' since ' || overdue_since from public.subscriptions where restaurant_id = tests.id('rest_a')),
  'payment_overdue since ' || ((select e from end_a) + 1), 'on the due day: payment overdue');
select tests.eq((select array_agg(recipient order by recipient) from public.notification_logs
                 where restaurant_id = tests.id('rest_a') and template = 'payment_due'),
  array['alerts@resto.test', 'owner.a@test.local'], 'the owner and the billing address hear about it');
select private.billing_daily((select e from end_a) + 4);
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'grace_period',
  'after 3 overdue days: grace period');
select tests.eq((select count(*)::int from public.notification_logs
                 where restaurant_id = tests.id('rest_a') and template = 'grace_started'), 2, 'announced to both');
select private.billing_daily((select e from end_a) + 11);
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'suspended',
  'after 7 grace days: suspended');
select private.billing_daily((select e from end_a) + 2);
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'suspended',
  'the daily job never moves a restaurant back');

select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_record_payment((select id from public.invoices where restaurant_id = tests.id('rest_a')
                                    and period_start = (select e from end_a) + 1), 57.82, 'cash');
select tests.as_superuser();
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'active',
  'paying the renewal invoice brings it back');
select tests.eq((select count(*)::int from public.notification_logs where restaurant_id = tests.id('rest_a') and status = 'queued'
                 and template in ('renewal_reminder', 'payment_due', 'grace_started', 'suspended')), 0,
  'emails about a debt that is now paid are dropped before they are sent');
select tests.eq((select count(*)::int from public.notification_logs
                 where restaurant_id = tests.id('rest_a') and template = 'reactivated'), 2,
  'and both hear that the restaurant is back');

------------------------------------------------------------------------------
-- New delays apply to a restaurant that is behind at once, in both directions
------------------------------------------------------------------------------
update public.subscriptions set current_period_start = current_date - 45, current_period_end = current_date - 15
  where restaurant_id = tests.id('rest_a');
select tests.eq(private.evaluate_subscription((select id from public.subscriptions where restaurant_id = tests.id('rest_a')),
  current_date), 'suspended', 'fifteen days after the paid time: suspended');
select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_update_subscription(tests.id('rest_a'), '{"grace_days": 30}');
select tests.as_superuser();
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'grace_period',
  'a longer grace brings a suspended restaurant back into its grace period');
select tests.eq((select event from public.billing_events where restaurant_id = tests.id('rest_a') order by id desc limit 1),
  'became_grace_period', 'as a billing event');
select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_update_subscription(tests.id('rest_a'), '{"grace_days": 5}');
select tests.as_superuser();
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'suspended',
  'and a shorter one suspends it at once');

------------------------------------------------------------------------------
-- The email queue (service role only)
------------------------------------------------------------------------------
insert into public.notification_logs (restaurant_id, template, recipient, payload, dedup_key, created_at, next_attempt_at)
values (tests.id('rest_a'), 'payment_due', 'old@test.local', '{}', 'test:old', now() - interval '4 days',
        now() - interval '4 days');
create temp table claimed (id uuid) on commit drop;
grant select, insert on claimed to service_role;
select tests.as_service();
insert into claimed select id from public.notifications_claim(3);
select tests.as_superuser();
select tests.eq((select count(*)::int from public.notification_logs
                 where id in (select id from claimed) and status = 'sending' and attempts = 1), 3,
  'the sender takes a batch and marks it as being sent');
select tests.eq((select status || ' ' || error from public.notification_logs where dedup_key = 'test:old'),
  'cancelled expired', 'an email that waited more than 3 days is no longer news and is dropped');
create temp table c3 on commit drop as select
  (select id from claimed order by id limit 1) as first,
  (select id from claimed order by id limit 1 offset 1) as second,
  (select id from claimed order by id limit 1 offset 2) as third;
grant select on c3 to service_role;

select tests.as_service();
select public.notifications_finish((select first from c3), true, 'msg-1');
select public.notifications_finish((select second from c3), false, null, 'provider down');
select tests.as_superuser();
select tests.eq((select status || ' ' || provider_message_id from public.notification_logs where id = (select first from c3)),
  'sent msg-1', 'a sent email is marked sent');
select tests.ok((select status = 'queued' and error = 'provider down' and next_attempt_at > now()
                 from public.notification_logs where id = (select second from c3)),
  'a failed email goes back to the queue for later');
select tests.as_service();
select tests.eq((select count(*)::int from public.notifications_claim(100) c where c.id in (select id from claimed)), 0,
  'neither the retry (not due yet) nor the email being sent is taken again');
select tests.as_superuser();
update public.notification_logs set next_attempt_at = now() - interval '1 minute' where id = (select third from c3);
select tests.as_service();
select tests.eq((select c.attempts from public.notifications_claim(100) c where c.id = (select third from c3)), 2,
  'an email stuck in sending for 15 minutes is taken again');
select tests.as_superuser();
update public.notification_logs set attempts = 5 where id = (select third from c3);
select tests.as_service();
select public.notifications_finish((select third from c3), false, null, 'bounced');
select public.notifications_finish((select first from c3), false, null, 'late');
select public.notifications_finish((select second from c3), false, null, 'address refused', true);
select tests.as_superuser();
select tests.eq((select status from public.notification_logs where id = (select third from c3)), 'failed',
  'after five tries an email is marked failed');
select tests.eq((select status from public.notification_logs where id = (select first from c3)), 'sent',
  'a sent email stays sent');
select tests.eq((select status from public.notification_logs where id = (select second from c3)), 'queued',
  'only an email being sent can be finished');
select tests.as_user(tests.id('owner_a'));
select tests.eq((select count(*)::int from public.notification_logs), 0, 'owners do not read the email log');

------------------------------------------------------------------------------
-- What the owner sees
------------------------------------------------------------------------------
select tests.eq((select public.dashboard_get_billing(tests.id('rest_a')) -> 'instructions' ->> 'ar'),
  'حوالة إلى حساب 12-345', 'the owner sees how to pay');
select tests.eq((select jsonb_array_length(public.dashboard_get_billing(tests.id('rest_a')) -> 'invoices')), 2,
  'and its invoices');
select tests.eq((select public.dashboard_get_restaurant(tests.id('rest_a')) -> 'billing' ->> 'status'), 'suspended',
  'the dashboard knows the subscription state (for its banner)');
select tests.as_user(tests.id('menu_a'));
select tests.throws(format('select public.dashboard_get_billing(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'a menu manager does not see billing');
select tests.ok((select (x -> 'billing') = 'null'::jsonb and (x -> 'can' ->> 'billing') = 'false'
                 from public.dashboard_get_restaurant(tests.id('rest_a')) x), 'nor the subscription banner');
select tests.as_user(tests.id('owner_b'));
select tests.throws(format('select public.dashboard_get_billing(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'another owner cannot read it');

------------------------------------------------------------------------------
-- The admin's billing page, payment proofs in a private bucket
------------------------------------------------------------------------------
select tests.as_user(tests.id('admin'), 'aal2');
select tests.ok((select b -> 'subscription' ->> 'status' = 'suspended' and jsonb_array_length(b -> 'invoices') = 2
                        and jsonb_array_length(b -> 'events') > 5 and jsonb_array_length(b -> 'emails') > 5
                 from public.admin_get_billing(tests.id('rest_a')) b),
  'the admin billing page has the subscription, invoices, events and emails');
select tests.eq((select public.admin_payment_proof((select id from ids where name = 'pay_a1')) ->> 'path'),
  tests.id('rest_a')::text || '/payments/proof-0001.webp', 'the proof of a payment is found');
select tests.eq((select public.admin_payment_proof((select id from ids where name = 'pay_a2'))), null::jsonb,
  'a payment without a proof has none');

select tests.as_superuser();
select tests.ok((select not b.public and b.allowed_mime_types = array['image/webp', 'application/pdf']
                 from storage.buckets b where b.id = 'billing'), 'the billing bucket is private: WebP pictures and PDFs');
select tests.as_user(tests.id('admin'), 'aal2');
select tests.lives(format($$insert into storage.objects (bucket_id, name) values ('billing', %L)$$,
  tests.id('rest_a')::text || '/payments/proof-0001.webp'), 'the admin stores a payment proof');
select tests.lives(format($$insert into storage.objects (bucket_id, name) values ('billing', %L)$$,
  tests.id('rest_a')::text || '/payments/receipt-0002.pdf'), 'or a PDF receipt');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('billing', %L)$$,
  tests.id('rest_a')::text || '/products/proof-0003.webp'), '42501', null, 'only in a payments folder');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('billing', %L)$$,
  tests.id('rest_a')::text || '/payments/proof-0003.html'), '42501', null, 'only pictures and PDFs');
select tests.as_user(tests.id('admin'), 'aal1');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('billing', %L)$$,
  tests.id('rest_a')::text || '/payments/proof-0004.webp'), '42501', null, 'not without MFA');
select tests.as_user(tests.id('owner_a'));
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('billing', %L)$$,
  tests.id('rest_a')::text || '/payments/proof-0005.webp'), '42501', null, 'owners cannot upload proofs');
select tests.eq((select count(*)::int from storage.objects where bucket_id = 'billing'), 0, 'nor see them');
select tests.as_user(tests.id('admin'), 'aal2');
select tests.eq((select count(*)::int from storage.objects where bucket_id = 'billing'), 2, 'the admin sees them');
select tests.eq(tests.affected(format($$delete from storage.objects where bucket_id = 'billing' and name = %L$$,
  tests.id('rest_a')::text || '/payments/proof-0001.webp')), 0, 'a proof that belongs to a payment stays');
select tests.eq(tests.affected(format($$delete from storage.objects where bucket_id = 'billing' and name = %L$$,
  tests.id('rest_a')::text || '/payments/receipt-0002.pdf')), 1, 'an upload whose payment failed can be removed');

------------------------------------------------------------------------------
-- Finance report: money in, reversals, costs
------------------------------------------------------------------------------
select tests.throws($$select public.admin_add_expense('{"month": "2026-13", "category": "hosting", "amount": 10}')$$,
  'RV001', 'INVALID_DATE', 'an expense needs a real month');
select tests.throws($$select public.admin_add_expense('{"month": "2026-12", "category": " ", "amount": 10}')$$,
  'RV001', 'INVALID_TEXT', 'a category');
select tests.throws($$select public.admin_add_expense('{"month": "2026-12", "category": "hosting", "amount": 0}')$$,
  'RV001', 'INVALID_PRICE', 'and an amount');
insert into ids select 'exp1', public.admin_add_expense(jsonb_build_object(
  'month', to_char(current_date, 'YYYY-MM'), 'category', 'hosting', 'amount', 120));
insert into ids select 'exp2', public.admin_add_expense(jsonb_build_object(
  'month', to_char(current_date, 'YYYY-MM'), 'category', 'email', 'amount', 30, 'note', 'Resend'));
select public.admin_delete_expense((select id from ids where name = 'exp2'));
select tests.throws('select public.admin_finance_report(current_date, current_date - 1)', 'RV001', 'INVALID_PERIOD',
  'a period ends after it starts');
select tests.as_superuser();
insert into public.ai_usage (restaurant_id, task, model, cost_usd) values (tests.id('rest_a'), 'menu_import', 'test-model', 0.25);
select tests.as_user(tests.id('admin'), 'aal2');
create temp table fin2 on commit drop as select public.admin_finance_report(current_date - 2, current_date + 2) as r;
select tests.as_superuser();
select tests.eq((select r -> 'revenue' from fin2),
  '{"net": 109.86, "payments": 6, "reversed": 486.16, "restaurants": 3, "per_restaurant": 36.62}'::jsonb,
  'reversed payments are subtracted from the money received');
select tests.eq((select sum((m ->> 'net')::numeric) from fin2, jsonb_array_elements(r -> 'monthly') m), 109.86,
  'the months add up to the total');
select tests.eq((select r -> 'expenses' ->> 'total' from fin2)::numeric, 120.00, 'expenses of the period');
select tests.eq((select r ->> 'ai_cost_usd' from fin2)::numeric, 0.25, 'and the AI cost in dollars');
select tests.eq((select (r -> 'receivables' ->> 'outstanding')::numeric from fin2),
  (select sum(total - private.invoice_paid(id)) from public.invoices where status in ('issued', 'partially_paid')),
  'still owed: every open invoice');

------------------------------------------------------------------------------
-- Switching plan, cancelling
------------------------------------------------------------------------------
select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_save_plan(jsonb_build_object(
  'id', (select id from ids where name = 'pro'), 'name', '{"ar": "الباقة الاحترافية"}'::jsonb, 'setup_fee', 299,
  'monthly_price', 79, 'yearly_price', 790, 'trial_days', 14, 'overdue_days', 5, 'grace_days', 10,
  'ai_monthly_limit_usd', 10, 'is_active', true));
select public.admin_update_subscription(tests.id('rest_b'), '{"plan_code": "pro", "apply_plan_prices": true}');
select tests.as_superuser();
select tests.eq((select setup_fee || ' ' || monthly_price || ' ' || yearly_price || ' ' || overdue_days || ' ' || grace_days
                 from public.subscriptions where restaurant_id = tests.id('rest_b')),
  '299.00 79.00 790.00 5 10', 'switching plan can copy that plan''s prices and delays');

select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_cancel_subscription((select id from ids where name = 'rest_d'), 'closed');
select tests.throws(format('select public.admin_issue_period_invoice(%L)', (select id from ids where name = 'rest_d')),
  'RB001', 'SUBSCRIPTION_CANCELLED', 'a cancelled subscription gets no invoices');
select tests.throws(format($$select public.admin_update_subscription(%L, '{"monthly_price": 1}')$$,
  (select id from ids where name = 'rest_d')), 'RB001', 'SUBSCRIPTION_CANCELLED', 'nor new terms');
select tests.as_superuser();
select tests.eq((select array_agg(recipient order by recipient) from public.notification_logs
                 where restaurant_id = (select id from ids where name = 'rest_d') and template = 'cancelled'),
  array['alerts@resto.test', 'owner.d@test.local'], 'a cancellation is announced');
select tests.eq((select count(*)::int from private.number_sequences where scope = 'invoice'), 1,
  'invoice numbers come from one platform-wide sequence');

------------------------------------------------------------------------------
-- Scheduled jobs: one function schedules them all; only the database owner runs it
------------------------------------------------------------------------------
select tests.as_superuser();
select tests.eq(private.schedule_jobs(), 0, 'without pg_cron (as here) there is nothing to schedule');
select tests.as_service();
select tests.throws('select private.schedule_jobs()', '42501', null, 'the server key cannot reschedule the jobs');
select tests.as_user(tests.id('admin'), 'aal2');
select tests.throws('select private.schedule_jobs()', '42501', null, 'nor can a platform admin');

------------------------------------------------------------------------------
-- The official tax document of an invoice: recorded on the frozen invoice, checked, traced
------------------------------------------------------------------------------
select tests.as_user(tests.id('owner_a'));
select tests.throws(format($$select public.admin_set_invoice_document(%L, '{"external_doc_id": "20045"}')$$,
  (select id from ids where name = 'inv_a1')), '42501', 'FORBIDDEN', 'an owner cannot record the tax document');
select tests.as_user(tests.id('admin'), 'aal2');
select tests.throws(format($$select public.admin_set_invoice_document(%L, '{"external_doc_id": "20 045"}')$$,
  (select id from ids where name = 'inv_a1')), 'RV001', 'INVALID_DOCUMENT_NUMBER', 'a document number has no spaces');
select tests.throws(format($$select public.admin_set_invoice_document(%L, '{"allocation_number": "123456789"}')$$,
  (select id from ids where name = 'inv_a1')), 'RV001', 'REQUIRED', 'an allocation number belongs to a document');
select tests.throws(format($$select public.admin_set_invoice_document(%L,
  '{"external_doc_id": "20045", "allocation_number": "1234-5678"}')$$, (select id from ids where name = 'inv_a1')),
  'RV001', 'INVALID_ALLOCATION_NUMBER', 'an allocation number is digits only');
select tests.throws(format($$select public.admin_set_invoice_document(%L, '{"external_doc_id": "20045"}')$$,
  gen_random_uuid()), 'RV001', 'NOT_FOUND', 'an unknown invoice');
select public.admin_set_invoice_document((select id from ids where name = 'inv_a1'),
  '{"external_doc_id": " INV/2026-20045 ", "allocation_number": "123456789"}');
select tests.as_superuser();
select tests.eq((select external_doc_id || ' ' || allocation_number || ' ' || status || ' ' || total
                 from public.invoices where id = (select id from ids where name = 'inv_a1')),
  'INV/2026-20045 123456789 paid 52.04', 'the paid invoice keeps its amounts and status and gets the document');
select tests.eq((select count(*)::int from public.billing_events
                 where event = 'tax_document' and restaurant_id = tests.id('rest_a')
                   and data ->> 'external_doc_id' = 'INV/2026-20045' and actor_kind = 'user'), 1,
  'the change is a billing event');
select tests.eq((select count(*)::int from public.notification_logs n
                 join public.billing_events e on n.dedup_key like '%:' || e.id
                 where e.event = 'tax_document'), 0, 'and sends no email');
select tests.as_user(tests.id('owner_a'));
select tests.eq((select count(*)::int from jsonb_array_elements(public.dashboard_get_billing(tests.id('rest_a')) -> 'invoices') i
                 where i ->> 'external_doc_id' = 'INV/2026-20045' and i ->> 'allocation_number' = '123456789'), 1,
  'the owner sees the tax invoice number');
select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_set_invoice_document((select id from ids where name = 'inv_a1'),
  '{"external_doc_id": "INV/2026-20045", "allocation_number": "123456789"}');
select tests.throws(format($$select public.admin_set_invoice_document(%L, '{"external_doc_id": "INV/2026-20045"}')$$,
  (select id from ids where name = 'inv_b2')), 'RV001', 'DOCUMENT_NUMBER_TAKEN', 'one document for one invoice');
select public.admin_set_invoice_document((select id from ids where name = 'inv_a1'), '{}');
select tests.as_superuser();
select tests.eq((select coalesce(external_doc_id, '-') || coalesce(allocation_number, '-')
                 from public.invoices where id = (select id from ids where name = 'inv_a1')), '--',
  'an empty form clears it');
select tests.eq((select array_agg(coalesce(data ->> 'external_doc_id', '-') || ' (was ' ||
                                  coalesce(data -> 'before' ->> 'external_doc_id', '-') || ')' order by id)
                 from public.billing_events where event = 'tax_document'),
  array['INV/2026-20045 (was -)', '- (was INV/2026-20045)'], 'saving the same values again records nothing');
