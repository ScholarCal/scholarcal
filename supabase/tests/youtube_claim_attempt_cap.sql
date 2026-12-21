-- Behavioural check of 20261119150000_youtube_claim_attempt_cap.sql on a
-- restored baseline. Run after scripts/test-schema-baseline.mjs (the baseline
-- re-application there requires an exact schema match).
\ir ../migrations/20261119150000_youtube_claim_attempt_cap.sql
-- Re-applying is a no-op.
\ir ../migrations/20261119150000_youtube_claim_attempt_cap.sql

BEGIN;
INSERT INTO auth.users(id, email) VALUES
  ('b1111111-1111-4111-8111-111111111111', 'youtube-claim@example.invalid')
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  v_user uuid := 'b1111111-1111-4111-8111-111111111111';
  v_free uuid := gen_random_uuid();
  v_pro uuid := gen_random_uuid();
  v_max uuid := gen_random_uuid();
  v_dead_job uuid := gen_random_uuid();
  v_retry_job uuid := gen_random_uuid();
  v_claimed record;
  v_job record;
  v_item record;
BEGIN
  ASSERT NOT has_function_privilege('authenticated', 'public.claim_youtube_summary_item(uuid,integer)', 'EXECUTE'), 'claim RPC must not be callable by clients';
  ASSERT has_function_privilege('service_role', 'public.claim_youtube_summary_item(uuid,integer)', 'EXECUTE'), 'service role must execute the claim RPC';

  -- Free was queued first, then pro, then max: priority must beat age.
  INSERT INTO public.youtube_summary_jobs(id, user_id, playlist_url, status, total_items, queue_tier, created_at)
  VALUES
    (v_free, v_user, 'https://www.youtube.com/playlist?list=free', 'queued', 1, 'free', now() - interval '30 minutes'),
    (v_pro, v_user, 'https://www.youtube.com/playlist?list=pro', 'queued', 1, 'pro', now() - interval '20 minutes'),
    (v_max, v_user, 'https://www.youtube.com/playlist?list=max', 'queued', 1, 'max', now() - interval '10 minutes'),
    (v_dead_job, v_user, 'https://www.youtube.com/playlist?list=dead', 'processing', 2, 'max', now() - interval '3 hours'),
    (v_retry_job, v_user, 'https://www.youtube.com/playlist?list=retry', 'processing', 1, 'free', now() - interval '3 hours');

  INSERT INTO public.youtube_summary_job_items(job_id, user_id, video_id, video_url, status, attempt_count, lease_token, lease_expires_at, created_at)
  VALUES
    (v_free, v_user, 'free1', 'https://www.youtube.com/watch?v=free1', 'queued', 0, NULL, NULL, now() - interval '30 minutes'),
    (v_pro, v_user, 'pro1', 'https://www.youtube.com/watch?v=pro1', 'queued', 0, NULL, NULL, now() - interval '20 minutes'),
    (v_max, v_user, 'max1', 'https://www.youtube.com/watch?v=max1', 'queued', 0, NULL, NULL, now() - interval '10 minutes'),
    -- Exhausted: third lease expired.
    (v_dead_job, v_user, 'dead1', 'https://www.youtube.com/watch?v=dead1', 'processing', 3, gen_random_uuid(), now() - interval '1 minute', now() - interval '3 hours'),
    (v_dead_job, v_user, 'done1', 'https://www.youtube.com/watch?v=done1', 'completed', 1, NULL, NULL, now() - interval '3 hours'),
    -- Second lease expired: still retryable, but ranked as free.
    (v_retry_job, v_user, 'retry1', 'https://www.youtube.com/watch?v=retry1', 'processing', 2, gen_random_uuid(), now() - interval '1 minute', now() - interval '3 hours');

  SELECT * INTO v_claimed FROM public.claim_youtube_summary_item(gen_random_uuid(), 600);
  ASSERT v_claimed.video_id = 'max1', format('max must be claimed first, got %s', v_claimed.video_id);

  -- The exhausted item was retired and its job settled in the same call.
  SELECT status, error, lease_token INTO v_item FROM public.youtube_summary_job_items WHERE video_id = 'dead1';
  ASSERT v_item.status = 'failed', format('exhausted item must fail, got %s', v_item.status);
  ASSERT v_item.error LIKE 'Stopped after 3 attempts%', format('exhausted item needs a reason, got %s', v_item.error);
  ASSERT v_item.lease_token IS NULL, 'exhausted item must drop its lease';
  SELECT * INTO v_job FROM public.youtube_summary_jobs WHERE id = v_dead_job;
  ASSERT v_job.status = 'completed', format('job with one success and one exhausted item must complete, got %s', v_job.status);
  ASSERT v_job.processed_items = 2 AND v_job.succeeded_items = 1 AND v_job.failed_items = 1,
    format('job counters must settle, got %s/%s/%s', v_job.processed_items, v_job.succeeded_items, v_job.failed_items);
  ASSERT v_job.last_error = '1 item(s) failed', format('job last_error must be set, got %s', v_job.last_error);

  SELECT * INTO v_claimed FROM public.claim_youtube_summary_item(gen_random_uuid(), 600);
  ASSERT v_claimed.video_id = 'pro1', format('pro must be claimed second, got %s', v_claimed.video_id);

  -- Free tier: the retryable expired item is older than the queued free item.
  SELECT * INTO v_claimed FROM public.claim_youtube_summary_item(gen_random_uuid(), 600);
  ASSERT v_claimed.video_id = 'retry1', format('retryable expired item must be re-claimed, got %s', v_claimed.video_id);
  ASSERT v_claimed.attempt_count = 3, format('re-claim must count the attempt, got %s', v_claimed.attempt_count);

  SELECT * INTO v_claimed FROM public.claim_youtube_summary_item(gen_random_uuid(), 600);
  ASSERT v_claimed.video_id = 'free1', format('free must be claimed last, got %s', v_claimed.video_id);

  -- After the third attempt's lease expires, the item is failed rather than re-claimed.
  UPDATE public.youtube_summary_job_items SET lease_expires_at = now() - interval '1 second' WHERE video_id = 'retry1';
  SELECT * INTO v_claimed FROM public.claim_youtube_summary_item(gen_random_uuid(), 600);
  ASSERT v_claimed.video_id IS NULL, format('nothing else is claimable, got %s', v_claimed.video_id);
  SELECT status INTO v_item FROM public.youtube_summary_job_items WHERE video_id = 'retry1';
  ASSERT v_item.status = 'failed', format('third expired lease must fail the item, got %s', v_item.status);
  SELECT * INTO v_job FROM public.youtube_summary_jobs WHERE id = v_retry_job;
  ASSERT v_job.status = 'failed' AND v_job.failed_items = 1, format('all-failed job must fail, got %s', v_job.status);
END $$;
ROLLBACK;
