import { BlogPostRepository, BLOG_FEED_SIZE } from '@/lib/blog/posts'
import { buildBlogRss } from '@/lib/blog/feed'

// Read per request (CDN-cached for 5 minutes) so new posts appear without a
// redeploy and a failed read is never baked into the build (BLG-003).
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const posts = await BlogPostRepository.public().latest(BLOG_FEED_SIZE)
    return new Response(buildBlogRss(posts), {
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
      },
    })
  } catch {
    return new Response('Feed temporarily unavailable', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60' },
    })
  }
}
