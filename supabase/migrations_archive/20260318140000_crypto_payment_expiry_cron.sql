-- Expire pending crypto payments past their expiry time.
-- Runs every 15 minutes via pg_cron.

DO $outer$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    BEGIN
      PERFORM cron.unschedule('expire-crypto-payments');
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

    PERFORM cron.schedule(
      'expire-crypto-payments',
      '*/15 * * * *',
      $cron$UPDATE crypto_payments SET status = 'expired' WHERE status = 'pending' AND expires_at < now()$cron$
    );
  END IF;
END
$outer$;
