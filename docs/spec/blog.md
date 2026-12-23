# Public blog

scholarcal.com/blog lists posts and serves each one at /blog/&lt;slug&gt;. Posts are rows in `public.blog_posts`. A Hermes bot publishes about three a week by INSERTing rows with the service role (Supabase CLI), so a new post needs no redeploy. The site reads with the anon key only.

## Decisions (Ethan)

- Posts live in the Supabase database, not in the repo, so publishing never redeploys the site.
- The bot writes with the service role. There are no write policies for anon or signed-in users.
- The footer has one "Blog" link. On 2026-12-22 Ethan asked for the blog in the site header too, so the header links to /blog next to [Learn](./learn.md), and page 1 of /blog shows four Learn lessons under the posts.

## Requirements

| ID | Contract |
|---|---|
| BLG-001 | `public.blog_posts` (migration `20261217120000_blog_posts.sql`) has a unique lowercase slug (`^[a-z0-9-]+$`), title, a description of at most 170 characters, markdown body, tags, optional keyword and hero image, author (default ScholarCal), status `draft`/`published` (default published), published_at, updated_at (kept current by a trigger) and created_at. RLS lets anon and authenticated SELECT only rows with status published and published_at ≤ now(); they have no write privilege or policy. Every site read repeats the same filter. |
| BLG-002 | /blog (newest first, 12 per page via `?page=`) and /blog/&lt;slug&gt; are server-rendered from the anon client with no cookies and no service role, revalidate every 5 minutes, and are public in middleware (including /blog/rss.xml). An unknown, draft or future slug returns 404. The sitemap lists /blog and every published post with lastModified = updated_at, and keeps the static pages if the blog read fails. |
| BLG-003 | Each post page has its title, description, canonical https://scholarcal.com/blog/&lt;slug&gt;, Open Graph `article` with published and modified time, a Twitter card and BlogPosting JSON-LD (headline, datePublished, dateModified, author, publisher ScholarCal). /blog/rss.xml is RSS 2.0 with the latest 30 posts and is linked from the index and posts with `<link rel="alternate" type="application/rss+xml">`. |
| BLG-004 | Markdown bodies are rendered on the server with raw HTML escaped (no script or event-handler injection), links limited to http(s), mailto, site-relative and #anchors, images limited to https or site-relative, and a markdown h1 shown as h2. |
| BLG-005 | The marketing footer has one "Blog" link to /blog under Company, and the marketing header links to /blog. |

## Publishing a post

```sql
insert into public.blog_posts (slug, title, description, body_markdown, tags, keyword)
values ('plan-finals-week', 'How to plan finals week', 'A five-step finals plan with ScholarCal.',
        E'## Step 1\n\n...', array['study','finals'], 'finals week plan');
```

Set `status = 'draft'` to hold a post, or a future `published_at` to schedule it. Edits bump `updated_at` automatically. A new or edited post shows within about 5 minutes.
