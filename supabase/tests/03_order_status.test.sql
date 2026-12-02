-- Order life cycle: allowed transitions, permissions per branch, concurrency, auto-cancel.

select tests.as_service();
create temp table o on commit drop as
select (public.place_order(tests.order_json()) ->> 'order_id')::uuid as a1,
       (public.place_order(tests.order_json(jsonb_build_object(
          'branch_id', tests.id('branch_a2'), 'customer_phone', '+972501111111',
          'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('fries_a'), 'quantity', 1)))))
        ->> 'order_id')::uuid as a2;
grant select on o to authenticated;

-- Branch manager of A1 runs the full happy path
select tests.as_user(tests.id('manager_a1'));
select tests.lives(format($$select public.set_order_status(%L, 'new', 'pending_confirmation')$$, (select a1 from o)),
  'new -> pending_confirmation');
select tests.throws(format($$select public.set_order_status(%L, 'new', 'accepted')$$, (select a1 from o)),
  'RO003', 'STALE_STATUS', 'acting on an outdated status is refused (two staff at once)');
select tests.lives(format($$select public.set_order_status(%L, 'pending_confirmation', 'accepted')$$, (select a1 from o)),
  'pending_confirmation -> accepted');
select tests.throws(format($$select public.set_order_status(%L, 'accepted', 'completed')$$, (select a1 from o)),
  'RO002', 'INVALID_TRANSITION', 'accepted cannot jump to completed');
select tests.lives(format($$select public.set_order_status(%L, 'accepted', 'preparing')$$, (select a1 from o)),
  'accepted -> preparing');
select tests.lives(format($$select public.set_order_status(%L, 'preparing', 'ready')$$, (select a1 from o)),
  'preparing -> ready');
select tests.lives(format($$select public.set_order_status(%L, 'ready', 'completed')$$, (select a1 from o)),
  'ready -> completed');
select tests.throws(format($$select public.set_order_status(%L, 'completed', 'cancelled', 'late')$$, (select a1 from o)),
  'RO002', 'INVALID_TRANSITION', 'a completed order cannot be cancelled');

select tests.as_superuser();
select tests.eq((select array_agg(to_status order by id) from public.order_status_history where order_id = (select a1 from o)),
  array['new', 'pending_confirmation', 'accepted', 'preparing', 'ready', 'completed'],
  'every step is in the history');
select tests.eq((select count(*)::int from public.order_status_history
                 where order_id = (select a1 from o) and actor_kind = 'staff' and actor_id = tests.id('manager_a1')),
  5, 'each staff step records who did it');
select tests.ok((select accepted_at is not null and ready_at is not null and completed_at is not null
                 from public.orders where id = (select a1 from o)), 'milestone timestamps are filled');

-- Permissions per branch and per role
select tests.as_user(tests.id('manager_a1'));
select tests.throws(format($$select public.set_order_status(%L, 'new', 'accepted')$$, (select a2 from o)),
  '42501', 'FORBIDDEN', 'branch A1 manager cannot touch an A2 order');
select tests.as_user(tests.id('menu_a'));
select tests.throws(format($$select public.set_order_status(%L, 'new', 'accepted')$$, (select a2 from o)),
  '42501', 'FORBIDDEN', 'the menu manager cannot change orders');
select tests.as_user(tests.id('owner_b'));
select tests.throws(format($$select public.set_order_status(%L, 'new', 'accepted')$$, (select a2 from o)),
  '42501', 'FORBIDDEN', 'another restaurant cannot change orders of A');
select tests.as_user(tests.id('staff_a2'));
select tests.throws(format($$select public.set_order_status(%L, 'new', 'cancelled', '  ')$$, (select a2 from o)),
  'RO001', 'REASON_REQUIRED', 'cancelling requires a reason');
select tests.lives(format($$select public.set_order_status(%L, 'new', 'cancelled', 'customer did not answer')$$, (select a2 from o)),
  'order staff of A2 cancels an A2 order with a reason');

-- Pausing orders
select tests.lives(format($$select public.set_orders_paused(%L, now() + interval '20 minutes')$$, tests.id('branch_a2')),
  'order staff pauses orders of its own branch');
select tests.throws(format($$select public.set_orders_paused(%L, now() + interval '20 minutes')$$, tests.id('branch_a1')),
  '42501', 'FORBIDDEN', 'order staff cannot pause another branch');
select tests.throws(format($$select public.set_orders_paused(%L, now() + interval '3 days')$$, tests.id('branch_a2')),
  'RO001', 'PAUSE_TOO_LONG', 'a pause cannot exceed 24 hours');

-- Auto-cancel: 'new' orders untouched for the branch window (6 hours) are cancelled by the system
select tests.as_service();
create temp table late on commit drop as
select (public.place_order(tests.order_json(jsonb_build_object('customer_phone', '+972506666666'))) ->> 'order_id')::uuid as id;
select tests.as_superuser();
select tests.eq(private.auto_cancel_orders(now() + interval '5 hours'), 0, 'nothing is cancelled before the window');
select tests.eq(private.auto_cancel_orders(now() + interval '7 hours'), 1, 'the unconfirmed order is cancelled after 6 hours');
select tests.eq((select status || '/' || cancelled_by || '/' || cancel_reason from public.orders where id = (select id from late)),
  'cancelled/system/not_confirmed', 'it is marked as cancelled by the system, not confirmed');
select tests.eq((select status from public.orders where id = (select a1 from o)), 'completed',
  'orders handled by staff are never auto-cancelled');
