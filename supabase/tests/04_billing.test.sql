-- Billing: admin-only operations, invoices, the append-only payments ledger and the
-- subscription life cycle driven by the daily tick (tested by passing future dates).

-- Only a platform admin with MFA can create restaurants
create temp table owner_c (id uuid) on commit drop;
insert into owner_c values (gen_random_uuid());
insert into auth.users (id, email) select id, 'owner.c@test.local' from owner_c;
grant select on owner_c to authenticated;

create temp table p on commit drop as select jsonb_build_object(
  'slug', 'Abu-Ali', 'name', '{"ar": "أبو علي", "he": "אבו עלי"}'::jsonb, 'plan_code', 'basic',
  'default_locale', 'ar', 'enabled_locales', '["ar", "he"]'::jsonb,
  'whatsapp_e164', '+972521234567', 'owner_user_id', (select id from owner_c), 'owner_name', 'علي') as body;
grant select on p to authenticated;

select tests.as_user(tests.id('owner_a'));
select tests.throws(format('select public.admin_create_restaurant(%L)', (select body from p)), '42501', 'FORBIDDEN',
  'a restaurant owner cannot create restaurants');
select tests.as_user(tests.id('admin'), 'aal1');
select tests.throws(format('select public.admin_create_restaurant(%L)', (select body from p)), '42501', 'FORBIDDEN',
  'an admin without MFA cannot create restaurants');

select tests.as_user(tests.id('admin'), 'aal2');
create temp table c on commit drop as select public.admin_create_restaurant((select body from p)) as rid;

select tests.as_superuser();
select tests.eq((select slug::text from public.restaurants where id = (select rid from c)), 'abu-ali', 'the link is stored in lower case');
select tests.eq((select count(*)::int from public.branches where restaurant_id = (select rid from c) and is_main), 1,
  'a main branch is created with the restaurant');
select tests.eq((select role from public.restaurant_users where restaurant_id = (select rid from c)), 'owner',
  'the owner account is linked');
select tests.eq((select status from public.subscriptions where restaurant_id = (select rid from c)), 'pending_payment',
  'a new restaurant starts in Pending Payment');
select tests.eq((select monthly_price from public.subscriptions where restaurant_id = (select rid from c)), 39.00,
  'the plan price is copied into the subscription');
select tests.eq(private.restaurant_public_mode((select rid from c)), 'demo', 'its page works as a demonstration');
select tests.eq((select count(*)::int from public.admin_audit_logs where restaurant_id = (select rid from c)
                 and entity = 'subscriptions'), 1, 'the subscription creation is audited');

-- Invoice: setup fee + first month
select tests.as_user(tests.id('admin'), 'aal2');
create temp table inv on commit drop as select public.admin_issue_invoice((select rid from c), jsonb_build_object(
  'period_start', current_date, 'period_end', current_date + 29, 'due_date', current_date + 7,
  'items', jsonb_build_array(
    jsonb_build_object('kind', 'setup_fee', 'description', '{"ar": "رسوم الإنشاء"}'::jsonb, 'unit_amount', 199),
    jsonb_build_object('kind', 'subscription', 'description', '{"ar": "اشتراك شهري"}'::jsonb, 'unit_amount', 39)))) as id;

select tests.as_superuser();
select tests.eq((select total from public.invoices where id = (select id from inv)), 238.00, 'invoice total 199 + 39');
select tests.eq((select status from public.invoices where id = (select id from inv)), 'issued', 'the invoice is issued');
select tests.ok((select invoice_no >= 1001 from public.invoices where id = (select id from inv)), 'the invoice got a number');
select tests.throws(format('update public.invoices set total = 1 where id = %L', (select id from inv)),
  'RF001', null, 'an issued invoice cannot be edited');
select tests.throws(format($$insert into public.invoice_items (restaurant_id, invoice_id, kind, description, unit_amount, amount)
                            values (%L, %L, 'adjustment', '{"ar":"x"}', 1, 1)$$, (select rid from c), (select id from inv)),
  'RF001', null, 'lines cannot be added to an issued invoice');
select tests.throws(format('delete from public.invoices where id = %L', (select id from inv)),
  'RF001', null, 'an issued invoice cannot be deleted');

-- Payments
select tests.as_user(tests.id('admin'), 'aal2');
create temp table pay1 on commit drop as
  select public.admin_record_payment((select id from inv), 100, 'cash', now(), 'R-1') as id;
select tests.as_superuser();
select tests.eq((select status from public.invoices where id = (select id from inv)), 'partially_paid', 'a partial payment');
select tests.eq((select status from public.subscriptions where restaurant_id = (select rid from c)), 'pending_payment',
  'a partial payment does not activate the restaurant');

select tests.as_user(tests.id('admin'), 'aal2');
select tests.throws(format($$select public.admin_record_payment(%L, 200, 'cash')$$, (select id from inv)),
  'RB001', 'OVERPAYMENT', 'paying more than the balance (138) is refused');
create temp table pay2 on commit drop as
  select public.admin_record_payment((select id from inv), 138, 'bank_transfer', now(), 'TRX-77') as id;

select tests.as_superuser();
select tests.eq((select status from public.invoices where id = (select id from inv)), 'paid', 'the invoice is paid');
select tests.eq((select status from public.subscriptions where restaurant_id = (select rid from c)), 'active',
  'full payment activates the restaurant');
select tests.eq((select current_period_end from public.subscriptions where restaurant_id = (select rid from c)),
  current_date + 29, 'the paid period comes from the invoice');
select tests.eq(private.restaurant_public_mode((select rid from c)), 'live', 'the page is now live');

-- The ledger is append-only, even for the database owner
select tests.throws(format('update public.payments set amount = 1 where id = %L', (select id from pay2)),
  'RA001', null, 'a payment cannot be edited');
select tests.throws(format('delete from public.payments where id = %L', (select id from pay2)),
  'RA001', null, 'a payment cannot be deleted');
select tests.throws('truncate public.payments cascade', 'RA001', null, 'the payments table cannot be truncated');

-- A correction is a reversal row
select tests.as_user(tests.id('admin'), 'aal2');
select tests.lives(format($$select public.admin_reverse_payment(%L, 'transfer returned by the bank')$$, (select id from pay2)),
  'a mistaken payment is reversed');
select tests.throws(format($$select public.admin_reverse_payment(%L, 'again')$$, (select id from pay2)),
  'RB001', 'PAYMENT_NOT_REVERSIBLE', 'a payment can be reversed only once');
select tests.as_superuser();
select tests.eq((select sum(amount) from public.payments where invoice_id = (select id from inv)), 100.00,
  'the balance reflects the reversal');
select tests.eq((select status from public.invoices where id = (select id from inv)), 'partially_paid',
  'the invoice is partially paid again');

-- Owners read their own billing, never another restaurant's, and cannot write it
select tests.as_user((select id from owner_c));
select tests.eq((select count(*)::int from public.invoices), 1, 'the owner sees its invoice');
select tests.eq((select count(*)::int from public.payments), 3, 'the owner sees its payments and the reversal');
select tests.throws(format($$insert into public.payments (restaurant_id, invoice_id, kind, amount, currency, method, paid_at)
                            values (%L, %L, 'payment', 10, 'ILS', 'cash', now())$$, (select rid from c), (select id from inv)),
  '42501', null, 'an owner cannot record a payment for itself');
select tests.throws(format($$select public.admin_record_payment(%L, 10, 'cash')$$, (select id from inv)),
  '42501', 'FORBIDDEN', 'an owner cannot call the admin payment function');
select tests.as_user(tests.id('owner_b'));
select tests.eq((select count(*)::int from public.invoices where restaurant_id = (select rid from c)), 0,
  'another owner cannot see these invoices');

-- Non-payment path driven by the daily tick: day+1 overdue, +3 grace, +10 suspended
select tests.as_superuser();
update public.subscriptions set current_period_start = current_date - 30, current_period_end = current_date - 1
  where restaurant_id = tests.id('rest_a');
select tests.eq(private.subscriptions_tick(current_date - 1), 0, 'nothing changes while the period is paid');
select private.subscriptions_tick(current_date);
select tests.eq((select status || ' since ' || overdue_since from public.subscriptions where restaurant_id = tests.id('rest_a')),
  'payment_overdue since ' || current_date, 'the day after the paid period: payment overdue');
select tests.eq(private.restaurant_public_mode(tests.id('rest_a')), 'live', 'the page still works while overdue');
select private.subscriptions_tick(current_date + 2);
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'payment_overdue',
  'still overdue on day 3');
select private.subscriptions_tick(current_date + 3);
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'grace_period',
  'after 3 overdue days: grace period');
select private.subscriptions_tick(current_date + 9);
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'grace_period',
  'still in grace on day 10');
select private.subscriptions_tick(current_date + 10);
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'suspended',
  'after 7 grace days: suspended');
select tests.eq(private.restaurant_public_mode(tests.id('rest_a')), 'off', 'a suspended restaurant is off');
select tests.eq((select array_agg(to_status order by id) from public.billing_events
                 where restaurant_id = tests.id('rest_a')),
  array['payment_overdue', 'grace_period', 'suspended'], 'each step is recorded in billing_events');
select tests.eq((select count(*)::int from public.products where restaurant_id = tests.id('rest_a')), 4,
  'suspension deletes no data');

-- A tick that was not run for weeks applies every step at once
update public.subscriptions set status = 'active', overdue_since = null,
  current_period_start = current_date - 60, current_period_end = current_date - 30
  where restaurant_id = tests.id('rest_b');
select private.subscriptions_tick(current_date);
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_b')), 'suspended',
  'a late tick catches up to suspended');

-- Paying reactivates a suspended restaurant at once
select tests.as_user(tests.id('admin'), 'aal2');
create temp table inv_a on commit drop as select public.admin_issue_invoice(tests.id('rest_a'), jsonb_build_object(
  'period_start', current_date, 'period_end', current_date + 29,
  'items', jsonb_build_array(jsonb_build_object('kind', 'subscription', 'description', '{"ar": "اشتراك"}'::jsonb,
                                                'unit_amount', 39)))) as id;
select public.admin_record_payment((select id from inv_a), 39, 'cash');
select tests.as_superuser();
select tests.eq((select status from public.subscriptions where restaurant_id = tests.id('rest_a')), 'active',
  'payment returns a suspended restaurant to active');
select tests.eq(private.restaurant_public_mode(tests.id('rest_a')), 'live', 'and its page is live again');

-- Trial
select tests.as_user(tests.id('admin'), 'aal2');
create temp table d on commit drop as select public.admin_create_restaurant(
  (select body from p) || jsonb_build_object('slug', 'trial-place', 'owner_user_id', null)) as rid;
select public.admin_grant_trial((select rid from d), 14);
select tests.as_superuser();
select tests.eq((select status || ' until ' || trial_ends_on from public.subscriptions where restaurant_id = (select rid from d)),
  'trial until ' || (current_date + 13), 'a 14-day trial ends on day 14 (inclusive)');
select tests.eq(private.restaurant_public_mode((select rid from d)), 'live', 'a trial restaurant is live');
select private.subscriptions_tick(current_date + 14);
select tests.eq((select status from public.subscriptions where restaurant_id = (select rid from d)), 'payment_overdue',
  'the day after the trial the restaurant becomes overdue');
select tests.as_user(tests.id('admin'), 'aal2');
select tests.throws(format('select public.admin_grant_trial(%L, 7)', (select rid from d)), 'RS001', 'INVALID_TRANSITION',
  'a trial can only start from Pending Payment');
select tests.lives(format($$select public.admin_cancel_subscription(%L, 'closed the business')$$, (select rid from d)),
  'the admin cancels a subscription with a reason');
select tests.as_superuser();
select tests.eq(private.restaurant_public_mode((select rid from d)), 'off', 'a cancelled restaurant is off');
