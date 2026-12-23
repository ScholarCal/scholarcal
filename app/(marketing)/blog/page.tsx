import type { Metadata } from 'next'
import Link from 'next/link'
import { BlogPostRepository, parseBlogPage } from '@/lib/blog/posts'
import { LessonCard } from '@/components/marketing/learn/LessonCard'
import { previews } from '@/lib/learn/library'
import { BLOG_DESCRIPTION, BLOG_FEED_ALTERNATES, BLOG_TITLE } from '@/lib/blog/feed'

// Server-rendered from blog_posts on request, so a row the publisher inserts
// shows up without a redeploy (BLG-002).
export const revalidate = 300

type BlogIndexProps = { searchParams: Promise<{ page?: string | string[] }> }

const BLOG_INDEX_METADATA: Metadata = {
  alternates: { canonical: '/blog', types: BLOG_FEED_ALTERNATES },
  title: `${BLOG_TITLE}`,
  description: BLOG_DESCRIPTION,
  openGraph: { type: 'website', title: BLOG_TITLE, description: BLOG_DESCRIPTION, url: 'https://scholarcal.com/blog', siteName: 'ScholarCal' },
  twitter: { card: 'summary', title: BLOG_TITLE, description: BLOG_DESCRIPTION },
}

export async function generateMetadata({ searchParams }: BlogIndexProps): Promise<Metadata> {
  const page = parseBlogPage((await searchParams).page)
  if (page <= 1) return BLOG_INDEX_METADATA
  return {
    ...BLOG_INDEX_METADATA,
    title: `${BLOG_TITLE} — Page ${page}`,
    alternates: { canonical: `/blog?page=${page}`, types: BLOG_FEED_ALTERNATES },
  }
}

const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })

export default async function BlogIndexPage({ searchParams }: BlogIndexProps) {
  const page = parseBlogPage((await searchParams).page)
  const { posts, totalPages } = await BlogPostRepository.public().listPage(page)

  return (
    <div className="container max-w-3xl py-16">
      <h1 className="text-3xl font-bold">Blog</h1>
      <p className="mt-4 text-muted-foreground">{BLOG_DESCRIPTION}</p>

      {posts.length === 0 ? (
        <p className="mt-12 text-sm text-muted-foreground">No posts yet. Check back soon.</p>
      ) : (
        <div className="mt-12 space-y-12">
          {posts.map((post) => (
            <article key={post.slug} className="relative border-l-2 border-border pl-6">
              <div className="absolute -left-[5px] top-1 h-2 w-2 rounded-full bg-primary" />
              <time dateTime={post.published_at} className="text-sm text-muted-foreground">
                {dateFormat.format(new Date(post.published_at))}
              </time>
              <h2 className="mt-1 text-xl font-semibold">
                <Link href={`/blog/${post.slug}`} className="hover:underline">
                  {post.title}
                </Link>
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">{post.description}</p>
              {post.tags?.length ? (
                <ul className="mt-3 flex flex-wrap gap-2" aria-label="Tags">
                  {post.tags.map((tag) => (
                    <li key={tag} className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground">
                      {tag}
                    </li>
                  ))}
                </ul>
              ) : null}
            </article>
          ))}
        </div>
      )}

      {page <= 1 ? (
        <section className="mt-16" aria-labelledby="blog-learn">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="blog-learn" className="text-xl font-semibold">Articles and guides</h2>
            <Link href="/learn" className="text-sm font-medium text-primary underline underline-offset-4">See all in Learn</Link>
          </div>
          <div className="mt-6 grid gap-6 sm:grid-cols-2">
            {previews.slice(0, 4).map((lesson) => <LessonCard key={lesson.slug} lesson={lesson} heading="h3" />)}
          </div>
        </section>
      ) : null}

      {totalPages > 1 ? (
        <nav className="mt-16 flex items-center justify-between text-sm" aria-label="Blog pages">
          {page > 1 ? (
            <Link href={page === 2 ? '/blog' : `/blog?page=${page - 1}`} rel="prev" className="text-muted-foreground hover:text-foreground">
              ← Newer posts
            </Link>
          ) : <span />}
          <span className="text-muted-foreground">Page {page} of {totalPages}</span>
          {page < totalPages ? (
            <Link href={`/blog?page=${page + 1}`} rel="next" className="text-muted-foreground hover:text-foreground">
              Older posts →
            </Link>
          ) : <span />}
        </nav>
      ) : null}
    </div>
  )
}
