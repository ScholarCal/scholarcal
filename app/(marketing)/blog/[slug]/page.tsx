import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { BlogPostRepository } from '@/lib/blog/posts'
import { blogPostJsonLd, blogPostMetadata } from '@/lib/blog/feed'
import { renderBlogMarkdown } from '@/lib/blog/markdown'
import { JsonLd } from '@/lib/marketing/storefront'
import { ARTICLE_PROSE } from '@/lib/marketing/articleProse'

// Rendered on the server and cached for 5 minutes: new or edited rows in
// blog_posts appear without a redeploy (BLG-002).
export const revalidate = 300

type BlogPostProps = { params: Promise<{ slug: string }> }

// One read per request, shared by generateMetadata and the page.
const loadPost = cache((slug: string) => BlogPostRepository.public().findBySlug(slug))

// No posts are built ahead of time; each slug is rendered on its first visit
// and then cached (ISR) for `revalidate` seconds.
export async function generateStaticParams() {
  return []
}

export async function generateMetadata({ params }: BlogPostProps): Promise<Metadata> {
  const post = await loadPost((await params).slug)
  if (!post) return { title: 'Post not found — ScholarCal', robots: { index: false } }
  return blogPostMetadata(post)
}

const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })

export default async function BlogPostPage({ params }: BlogPostProps) {
  const post = await loadPost((await params).slug)
  if (!post) notFound()

  return (
    <article className="container max-w-3xl py-16">
      <JsonLd data={blogPostJsonLd(post)} />
      <Link href="/blog" className="text-sm text-muted-foreground hover:text-foreground">
        ← Blog
      </Link>
      <h1 className="mt-6 text-3xl font-bold">{post.title}</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        <time dateTime={post.published_at}>{dateFormat.format(new Date(post.published_at))}</time>
        {' · '}
        {post.author}
      </p>
      {post.tags?.length ? (
        <ul className="mt-4 flex flex-wrap gap-2" aria-label="Tags">
          {post.tags.map((tag) => (
            <li key={tag} className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground">
              {tag}
            </li>
          ))}
        </ul>
      ) : null}
      {post.hero_image_url && /^https:\/\//i.test(post.hero_image_url) ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote hosts are not in next/image's allowlist
        <img src={post.hero_image_url} alt="" className="mt-8 w-full rounded-lg" />
      ) : null}
      {/* renderBlogMarkdown escapes raw HTML and drops unsafe link/image URLs (BLG-004). */}
      <div className={`mt-10 ${ARTICLE_PROSE}`} dangerouslySetInnerHTML={{ __html: renderBlogMarkdown(post.body_markdown) }} />
    </article>
  )
}
