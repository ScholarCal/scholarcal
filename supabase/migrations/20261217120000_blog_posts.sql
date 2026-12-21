-- BLG-001: public blog posts for scholarcal.com/blog.
--
-- A Hermes bot publishes posts by INSERTing rows here with the service role
-- (Supabase CLI), so a new post needs no redeploy. The site reads with the
-- anon key only, and RLS shows a row only when it is published and its
-- published_at has passed (so a future published_at schedules the post).
-- There are no write policies: anon and authenticated can never write.
--
-- Additive and re-runnable.

CREATE TABLE IF NOT EXISTS public.blog_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CONSTRAINT blog_posts_slug_format CHECK (slug ~ '^[a-z0-9-]+$'),
  title text NOT NULL,
  description text NOT NULL CONSTRAINT blog_posts_description_length CHECK (char_length(description) <= 170),
  body_markdown text NOT NULL,
  tags text[] NOT NULL DEFAULT '{}',
  keyword text,
  hero_image_url text,
  author text NOT NULL DEFAULT 'ScholarCal',
  status text NOT NULL DEFAULT 'published' CONSTRAINT blog_posts_status_check CHECK (status IN ('draft', 'published')),
  published_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_blog_posts_published_at
  ON public.blog_posts (published_at DESC);

-- Keep updated_at current on every edit (sitemap lastModified and the post's
-- dateModified read it).
CREATE OR REPLACE FUNCTION public.blog_posts_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS blog_posts_touch_updated_at ON public.blog_posts;
CREATE TRIGGER blog_posts_touch_updated_at
  BEFORE UPDATE ON public.blog_posts
  FOR EACH ROW EXECUTE FUNCTION public.blog_posts_touch_updated_at();

ALTER TABLE public.blog_posts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS blog_posts_public_read ON public.blog_posts;
CREATE POLICY blog_posts_public_read ON public.blog_posts
  FOR SELECT TO anon, authenticated
  USING (status = 'published' AND published_at <= now());

REVOKE ALL ON TABLE public.blog_posts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.blog_posts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.blog_posts TO service_role;
