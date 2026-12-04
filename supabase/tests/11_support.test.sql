-- Support requests (MVP): owners open them from their dashboard, the platform team reads every
-- restaurant's requests and sets their status; each new request is emailed to the platform team.

create temp table ids (name text primary key, id uuid) on commit drop;
grant select, insert on ids to authenticated, service_role, anon;

select tests.as_user(tests.id('owner_a'));
select tests.throws(format($$select public.support_open_ticket(%L, '{"subject": "Hi", "body": "x"}')$$, tests.id('rest_a')),
  'RV001', 'INVALID_SUBJECT', 'a subject has at least 3 characters');
select tests.throws(format($$select public.support_open_ticket(%L, '{"subject": "الطلبات لا تصل", "body": "  "}')$$,
  tests.id('rest_a')), 'RV001', 'REQUIRED', 'and the request says something');
insert into ids select 't1', public.support_open_ticket(tests.id('rest_a'),
  '{"subject": "  الطلبات لا تصل ", "body": "منذ الصباح لا تصلنا رسائل واتساب."}');
select tests.eq((select jsonb_array_length(public.support_list_tickets(tests.id('rest_a')))), 1, 'the owner sees the request');
select tests.eq((select public.support_list_tickets(tests.id('rest_a')) -> 0 ->> 'subject') || ' / '
                || (select public.support_list_tickets(tests.id('rest_a')) -> 0 ->> 'status'),
  'الطلبات لا تصل / open', 'trimmed, and waiting for an answer');
select tests.throws(format($$select public.admin_set_ticket_status(%L, 'resolved')$$, (select id from ids where name = 't1')),
  '42501', 'FORBIDDEN', 'an owner cannot change its status');
select tests.throws('select public.admin_list_tickets()', '42501', 'FORBIDDEN', 'nor read the requests of other restaurants');
select tests.eq((select public.dashboard_get_restaurant(tests.id('rest_a')) -> 'can' ->> 'support'), 'true',
  'owners may ask for support');

select tests.as_user(tests.id('menu_a'));
select tests.throws(format($$select public.support_open_ticket(%L, '{"subject": "مساعدة", "body": "x"}')$$, tests.id('rest_a')),
  '42501', 'FORBIDDEN', 'a menu manager cannot open requests');
select tests.throws(format('select public.support_list_tickets(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN', 'nor read them');
select tests.eq((select public.dashboard_get_restaurant(tests.id('rest_a')) -> 'can' ->> 'support'), 'false',
  'and the dashboard knows it');
select tests.as_user(tests.id('owner_b'));
select tests.throws(format('select public.support_list_tickets(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'another restaurant cannot read them');
select tests.as_anon();
select tests.throws(format('select public.support_list_tickets(%L)', tests.id('rest_a')), '42501', null, 'nor can visitors');

select tests.as_superuser();
select tests.eq((select array_agg(recipient || ' ' || (payload ->> 'audience')) from public.notification_logs
                 where template = 'support_ticket'),
  array['admin@test.local admin'], 'the platform team is told by email, not the owner');
select tests.eq((select payload -> 'ticket' ->> 'subject' from public.notification_logs where template = 'support_ticket'),
  'الطلبات لا تصل', 'with the request itself');

select tests.as_user(tests.id('admin'), 'aal2');
select tests.eq((select jsonb_array_length(public.admin_list_tickets())), 1, 'the platform team sees every request');
select tests.eq((select public.admin_list_tickets() -> 0 -> 'restaurant' ->> 'slug'),
  (select slug::text from public.restaurants where id = tests.id('rest_a')), 'with its restaurant');
select tests.throws($$select public.admin_list_tickets('lost')$$, 'RV001', 'INVALID_OPTION', 'statuses are known');
select tests.lives(format($$select public.admin_set_ticket_status(%L, 'resolved')$$, (select id from ids where name = 't1')),
  'the admin marks the request resolved');
select tests.eq((select jsonb_array_length(public.admin_list_tickets('open'))), 0, 'no request is waiting any more');
select tests.throws(format($$select public.admin_set_ticket_status(%L, 'done')$$, (select id from ids where name = 't1')),
  'RV001', 'INVALID_OPTION', 'an unknown status is refused');
select tests.throws($$select public.admin_set_ticket_status('00000000-0000-0000-0000-000000000000', 'closed')$$,
  'RV001', 'NOT_FOUND', 'an unknown request is refused');
select tests.as_user(tests.id('admin'), 'aal1');
select tests.throws('select public.admin_list_tickets()', '42501', 'FORBIDDEN', 'not without MFA');
select tests.as_user(tests.id('owner_a'));
select tests.eq((select public.support_list_tickets(tests.id('rest_a')) -> 0 ->> 'status'), 'resolved',
  'the owner sees the new status');

-- at most 10 requests wait at once
select tests.as_superuser();
insert into public.support_tickets (restaurant_id, created_by, subject, body)
select tests.id('rest_a'), tests.id('owner_a'), 'طلب رقم ' || g, 'نص' from generate_series(1, 10) g;
select tests.as_user(tests.id('owner_a'));
select tests.throws(format($$select public.support_open_ticket(%L, '{"subject": "طلب آخر", "body": "نص"}')$$, tests.id('rest_a')),
  'RV001', 'TOO_MANY_OPEN_TICKETS', 'at most 10 requests wait at once');
