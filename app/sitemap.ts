import type { MetadataRoute } from 'next'
import { BlogPostRepository, blogPostUrl } from '@/lib/blog/posts'
import { lessons } from '@/lib/learn/library'

// Re-read published blog posts every 5 minutes so new ones are listed
// without a redeploy (BLG-002).
export const revalidate = 300

const STATIC_PATHS = [
  '/', '/agents', '/scholarcal', '/world', '/product', '/integrations', '/pricing',
  '/enterprise', '/download', '/docs', '/docs/agent-skills', '/docs/api', '/docs/sdk',
  '/about', '/contact', '/help', '/security', '/changelog', '/privacy', '/terms', '/blog',
  '/learn', ...lessons.map(({ slug }) => `/learn/${slug}`),
]

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages: MetadataRoute.Sitemap = STATIC_PATHS.map(path => ({ url: `https://scholarcal.com${path}` }))
  let posts: Awaited<ReturnType<BlogPostRepository['sitemapEntries']>> = []
  try {
    posts = await BlogPostRepository.public().sitemapEntries()
  } catch {
    // A failed blog read must not drop the rest of the sitemap.
  }
  return [
    ...pages,
    ...posts.map(post => ({ url: blogPostUrl(post.slug), lastModified: new Date(post.updated_at) })),
  ]
}
