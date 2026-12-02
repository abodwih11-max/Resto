-- Scheduled jobs (Supabase Cron / pg_cron). Skipped where pg_cron is not installed (local tests).
-- Times are UTC: 01:05 UTC is 03:05 or 04:05 in Jerusalem/Hebron depending on daylight saving.

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('auto-cancel-unconfirmed-orders', '*/10 * * * *',
                          $job$select private.auto_cancel_orders()$job$);
    perform cron.schedule('subscriptions-daily-tick', '5 1 * * *',
                          $job$select private.subscriptions_tick(current_date)$job$);
    perform cron.schedule('rate-limit-cleanup', '17 * * * *',
                          $job$delete from private.rate_limits where window_start < now() - interval '1 day'$job$);
  end if;
end
$$;
