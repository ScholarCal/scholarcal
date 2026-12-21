import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Read side of the public blog (BLG-001..003).
 *
 * Posts are rows in `public.blog_posts`, inserted by the Hermes publishing
 * bot with the service role. The site only ever reads them with the anon
 * key: RLS already hides drafts and future posts, and every query here
 * repeats that filter so a policy mistake cannot leak a draft.
 */

export const BLOG_ORIGIN = 'https://scholarcal.com'
export const BLOG_PAGE_SIZE = 12
export const BLOG_FEED_SIZE = 30
export const BLOG_SLUG_PATTERN = /^[a-z0-9-]+$/

export type BlogPostSummary = {
  slug: string
  title: string
  description: string
  tags: string[]
  keyword: string | null
  hero_image_url: string | null
  author: string
  published_at: string
  updated_at: string
}

export type BlogPost = BlogPostSummary & { body_markdown: string }

export type BlogPostPage = {
  posts: BlogPostSummary[]
  page: number
  totalPages: number
}

export type BlogSitemapEntry = { slug: string; updated_at: string }

const SUMMARY_COLUMNS = 'slug,title,description,tags,keyword,hero_image_url,author,published_at,updated_at'
const POST_COLUMNS = `${SUMMARY_COLUMNS},body_markdown`

export function blogPostUrl(slug: string): string {
  return `${BLOG_ORIGIN}/blog/${slug}`
}

export function isValidBlogSlug(slug: string): boolean {
  return slug.length > 0 && slug.length <= 200 && BLOG_SLUG_PATTERN.test(slug)
}

/** Parses `?page=` into a 1-based page number; anything invalid is page 1. */
export function parseBlogPage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value
  const page = Number.parseInt(raw ?? '', 10)
  return Number.isFinite(page) && page > 0 ? page : 1
}

// Until the blog_posts migration is applied the table does not exist; the
// blog then reads as empty instead of failing every page with a 500.
function isMissingTable(error: { code?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

export class BlogPostRepository {
  constructor(private readonly db: SupabaseClient | null) {}

  /**
   * Anon client with no session or cookies: the blog is the same for every
   * visitor, and reading cookies would stop the post pages from caching.
   * Never the service role.
   */
  static public(): BlogPostRepository {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    if (!url || !key) return new BlogPostRepository(null)
    return new BlogPostRepository(
      createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }),
    )
  }

  private published(columns: string, options?: { count: 'exact' }) {
    return this.db!
      .from('blog_posts')
      .select(columns, options)
      .eq('status', 'published')
      .lte('published_at', new Date().toISOString())
  }

  async listPage(page: number, pageSize = BLOG_PAGE_SIZE): Promise<BlogPostPage> {
    if (!this.db) return { posts: [], page, totalPages: 0 }
    const from = (page - 1) * pageSize
    const { data, count, error } = await this.published(SUMMARY_COLUMNS, { count: 'exact' })
      .order('published_at', { ascending: false })
      .range(from, from + pageSize - 1)
    if (isMissingTable(error)) return { posts: [], page, totalPages: 0 }
    if (error) throw new Error(`blog_posts list failed: ${error.message}`)
    const total = count ?? 0
    return {
      posts: (data ?? []) as unknown as BlogPostSummary[],
      page,
      totalPages: Math.ceil(total / pageSize),
    }
  }

  async findBySlug(slug: string): Promise<BlogPost | null> {
    if (!this.db || !isValidBlogSlug(slug)) return null
    const { data, error } = await this.published(POST_COLUMNS).eq('slug', slug).maybeSingle()
    if (isMissingTable(error)) return null
    if (error) throw new Error(`blog_posts read failed: ${error.message}`)
    return (data as unknown as BlogPost | null) ?? null
  }

  async latest(limit = BLOG_FEED_SIZE): Promise<BlogPost[]> {
    if (!this.db) return []
    const { data, error } = await this.published(POST_COLUMNS)
      .order('published_at', { ascending: false })
      .limit(limit)
    if (isMissingTable(error)) return []
    if (error) throw new Error(`blog_posts feed failed: ${error.message}`)
    return (data ?? []) as unknown as BlogPost[]
  }

  async sitemapEntries(): Promise<BlogSitemapEntry[]> {
    if (!this.db) return []
    const { data, error } = await this.published('slug,updated_at')
      .order('published_at', { ascending: false })
      .limit(5000)
    if (isMissingTable(error)) return []
    if (error) throw new Error(`blog_posts sitemap failed: ${error.message}`)
    return (data ?? []) as unknown as BlogSitemapEntry[]
  }
}
