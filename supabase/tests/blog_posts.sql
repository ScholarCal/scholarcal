-- Behavioural check of 20261217120000_blog_posts.sql (BLG-001) on a restored
-- baseline. Run after scripts/test-schema-baseline.mjs.
\ir ../migrations/20261217120000_blog_posts.sql
-- Re-applying is a no-op.
\ir ../migrations/20261217120000_blog_posts.sql

BEGIN;

DO $$
BEGIN
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.blog_posts'::regclass), 'blog_posts must have RLS';
  ASSERT has_table_privilege('anon', 'public.blog_posts', 'SELECT'), 'anon reads published posts';
  ASSERT NOT has_table_privilege('anon', 'public.blog_posts', 'INSERT'), 'anon must not insert';
  ASSERT NOT has_table_privilege('anon', 'public.blog_posts', 'UPDATE'), 'anon must not update';
  ASSERT NOT has_table_privilege('authenticated', 'public.blog_posts', 'INSERT'), 'users must not insert';
  ASSERT NOT has_table_privilege('authenticated', 'public.blog_posts', 'DELETE'), 'users must not delete';
  ASSERT (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'blog_posts' AND cmd <> 'SELECT') = 0,
    'no write policies';
  ASSERT to_regclass('public.idx_blog_posts_published_at') IS NOT NULL, 'published_at index';
END $$;

-- Defaults: a minimal insert by the publisher is a live post by ScholarCal.
INSERT INTO public.blog_posts (slug, title, description, body_markdown, tags)
VALUES ('live-post', 'Live', 'A live post.', 'Body', ARRAY['study']);
INSERT INTO public.blog_posts (slug, title, description, body_markdown, status)
VALUES ('draft-post', 'Draft', 'A draft.', 'Body', 'draft');
INSERT INTO public.blog_posts (slug, title, description, body_markdown, published_at)
VALUES ('future-post', 'Future', 'Scheduled.', 'Body', now() + interval '1 day');

DO $$
DECLARE v record;
BEGIN
  SELECT * INTO v FROM public.blog_posts WHERE slug = 'live-post';
  ASSERT v.status = 'published' AND v.author = 'ScholarCal', 'defaults to a published ScholarCal post';
  ASSERT v.published_at IS NOT NULL AND v.created_at IS NOT NULL, 'timestamps default';
END $$;

-- Constraints reject bad slugs, long descriptions, unknown statuses and duplicates.
DO $$
BEGIN
  BEGIN
    INSERT INTO public.blog_posts (slug, title, description, body_markdown) VALUES ('Bad Slug!', 't', 'd', 'b');
    RAISE EXCEPTION 'bad slug accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.blog_posts (slug, title, description, body_markdown) VALUES ('long-desc', 't', repeat('x', 171), 'b');
    RAISE EXCEPTION '171-char description accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.blog_posts (slug, title, description, body_markdown, status) VALUES ('bad-status', 't', 'd', 'b', 'archived');
    RAISE EXCEPTION 'unknown status accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.blog_posts (slug, title, description, body_markdown) VALUES ('live-post', 't', 'd', 'b');
    RAISE EXCEPTION 'duplicate slug accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END $$;

-- updated_at moves on edit.
UPDATE public.blog_posts SET updated_at = now() - interval '2 days' WHERE slug = 'live-post';
DO $$ BEGIN
  ASSERT (SELECT updated_at FROM public.blog_posts WHERE slug = 'live-post') >= now() - interval '1 minute',
    'trigger keeps updated_at current';
END $$;

-- Visitors see only published posts whose time has come, and cannot write.
SET LOCAL ROLE anon;
DO $$ BEGIN
  ASSERT (SELECT array_agg(slug) FROM public.blog_posts) = ARRAY['live-post'], 'anon sees only the live post';
END $$;
DO $$ BEGIN
  BEGIN
    INSERT INTO public.blog_posts (slug, title, description, body_markdown) VALUES ('anon-post', 't', 'd', 'b');
    RAISE EXCEPTION 'anon insert accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd1111111-1111-4111-8111-111111111111', true);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.blog_posts) = 1, 'signed-in users see only the live post';
END $$;
RESET ROLE;

ROLLBACK;
