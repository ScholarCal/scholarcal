import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BlogPost } from './posts'

const repo = {
  listPage: vi.fn(),
  findBySlug: vi.fn(),
  latest: vi.fn(),
  sitemapEntries: vi.fn(),
}

vi.mock('@/lib/blog/posts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./posts')>()
  class MockedRepository extends actual.BlogPostRepository {
    static public() {
      return repo as unknown as InstanceType<typeof actual.BlogPostRepository>
    }
  }
  return { ...actual, BlogPostRepository: MockedRepository }
})

const post: BlogPost = {
  slug: 'plan-finals-week',
  title: 'How to plan finals week <fast> & calm',
  description: 'A five-step plan for finals week with ScholarCal.',
  body_markdown: '# Intro\n\nHello **world**.',
  tags: ['study', 'finals'],
  keyword: 'finals week plan',
  hero_image_url: null,
  author: 'ScholarCal',
  published_at: '2026-12-15T14:00:00.000Z',
  updated_at: '2026-12-16T09:30:00.000Z',
}

beforeEach(() => {
  for (const fn of Object.values(repo)) fn.mockReset()
})

describe('blog sitemap (BLG-002)', () => {
  it('TC-BLG-002-01: lists /blog and every published post with lastModified = updated_at', async () => {
    repo.sitemapEntries.mockResolvedValue([
      { slug: 'plan-finals-week', updated_at: '2026-12-16T09:30:00.000Z' },
      { slug: 'agent-calendar', updated_at: '2026-12-10T00:00:00.000Z' },
    ])
    const { default: sitemap } = await import('../../app/sitemap')
    const entries = await sitemap()
    const urls = entries.map(e => e.url)
    expect(urls).toContain('https://scholarcal.com/blog')
    expect(urls).toContain('https://scholarcal.com/')
    const entry = entries.find(e => e.url === 'https://scholarcal.com/blog/plan-finals-week')
    expect(entry?.lastModified).toEqual(new Date('2026-12-16T09:30:00.000Z'))
    expect(urls).toContain('https://scholarcal.com/blog/agent-calendar')
  })

  it('TC-BLG-002-02: a failed blog read keeps the rest of the sitemap', async () => {
    repo.sitemapEntries.mockRejectedValue(new Error('db down'))
    const { default: sitemap } = await import('../../app/sitemap')
    const urls = (await sitemap()).map(e => e.url)
    expect(urls).toContain('https://scholarcal.com/blog')
    expect(urls).toContain('https://scholarcal.com/pricing')
  })
})

describe('blog post page (BLG-002)', () => {
  it('TC-BLG-002-03: an unknown or draft slug is a 404', async () => {
    repo.findBySlug.mockResolvedValue(null) // drafts and future posts are filtered out by the read
    const { default: Page, generateMetadata } = await import('../../app/(marketing)/blog/[slug]/page')
    await expect(Page({ params: Promise.resolve({ slug: 'not-a-real-post' }) })).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    })
    const meta = await generateMetadata({ params: Promise.resolve({ slug: 'not-a-real-post' }) })
    expect(meta.robots).toEqual({ index: false })
  })

  it('TC-BLG-002-04: pages are server-rendered with revalidation and never use the service role or cookies', () => {
    for (const file of [
      'app/(marketing)/blog/page.tsx',
      'app/(marketing)/blog/[slug]/page.tsx',
      'app/(marketing)/blog/rss.xml/route.ts',
      'lib/blog/posts.ts',
    ]) {
      const src = readFileSync(file, 'utf8')
      expect(src, file).not.toMatch(/SERVICE_ROLE|createAdminClient|lib\/supabase\/admin|cookies\(|use client/)
    }
    expect(readFileSync('app/(marketing)/blog/page.tsx', 'utf8')).toMatch(/export const revalidate = 300/)
    expect(readFileSync('app/(marketing)/blog/[slug]/page.tsx', 'utf8')).toMatch(/export const revalidate = 300/)
  })
})

describe('blog read filters (BLG-001)', () => {
  it('TC-BLG-001-02: every read repeats the published + published_at <= now filter', async () => {
    const { BlogPostRepository } = await vi.importActual<typeof import('./posts')>('./posts')
    const calls: Array<[string, unknown[]]> = []
    const builder: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'lte', 'order', 'range', 'limit']) {
      builder[method] = (...args: unknown[]) => { calls.push([method, args]); return builder }
    }
    builder.maybeSingle = async () => ({ data: null, error: null })
    builder.then = (resolve: (v: unknown) => void) => resolve({ data: [], count: 0, error: null })
    const db = { from: (table: string) => { calls.push(['from', [table]]); return builder } }
    const repository = new BlogPostRepository(db as never)

    for (const read of [
      () => repository.findBySlug('plan-finals-week'),
      () => repository.listPage(1),
      () => repository.latest(),
      () => repository.sitemapEntries(),
    ]) {
      calls.length = 0
      await read()
      expect(calls).toContainEqual(['from', ['blog_posts']])
      expect(calls).toContainEqual(['eq', ['status', 'published']])
      expect(calls.some(([m, a]) => m === 'lte' && a[0] === 'published_at')).toBe(true)
    }
    // Before the migration is applied the blog reads as empty, not as a 500.
    const missing: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'lte', 'order', 'range', 'limit']) missing[method] = () => missing
    missing.maybeSingle = async () => ({ data: null, error: { code: 'PGRST205', message: 'missing' } })
    missing.then = (resolve: (v: unknown) => void) => resolve({ data: null, count: null, error: { code: '42P01', message: 'missing' } })
    const unmigrated = new BlogPostRepository({ from: () => missing } as never)
    expect(await unmigrated.findBySlug('plan-finals-week')).toBeNull()
    expect(await unmigrated.listPage(1)).toEqual({ posts: [], page: 1, totalPages: 0 })
    expect(await unmigrated.latest()).toEqual([])
    expect(await unmigrated.sitemapEntries()).toEqual([])
    missing.then = (resolve: (v: unknown) => void) => resolve({ data: null, count: null, error: { code: '57014', message: 'timeout' } })
    await expect(unmigrated.listPage(1)).rejects.toThrow(/timeout/)

    // Slugs that can never exist are not even queried.
    calls.length = 0
    expect(await repository.findBySlug('../etc/passwd')).toBeNull()
    expect(calls).toHaveLength(0)
  })
})

describe('blog RSS and SEO (BLG-003)', () => {
  it('TC-BLG-003-01: /blog/rss.xml is RSS 2.0 with the latest posts, escaped', async () => {
    repo.latest.mockResolvedValue([post])
    const { GET } = await import('../../app/(marketing)/blog/rss.xml/route')
    const response = await GET()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/rss+xml')
    const xml = await response.text()
    expect(repo.latest).toHaveBeenCalledWith(30)
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<rss version="2.0"/)
    expect(xml).toContain('<link>https://scholarcal.com/blog</link>')
    expect(xml).toContain('<atom:link href="https://scholarcal.com/blog/rss.xml" rel="self"')
    expect(xml).toContain('<title>How to plan finals week &lt;fast&gt; &amp; calm</title>')
    expect(xml).toContain('<guid isPermaLink="true">https://scholarcal.com/blog/plan-finals-week</guid>')
    expect(xml).toContain('<pubDate>Tue, 15 Dec 2026 14:00:00 GMT</pubDate>')
    expect(xml).toContain('<category>finals</category>')
    expect(xml).not.toContain('<fast>')
  })

  it('TC-BLG-003-02: post metadata has canonical, Open Graph article and Twitter card; JSON-LD is a BlogPosting', async () => {
    const { blogPostMetadata, blogPostJsonLd } = await import('./feed')
    const meta = blogPostMetadata(post)
    expect(meta.alternates?.canonical).toBe('https://scholarcal.com/blog/plan-finals-week')
    expect(meta.alternates?.types).toHaveProperty('application/rss+xml')
    expect(meta.description).toBe(post.description)
    expect(meta.openGraph).toMatchObject({ type: 'article', publishedTime: post.published_at, modifiedTime: post.updated_at })
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image' })
    expect(blogPostJsonLd(post)).toMatchObject({
      '@type': 'BlogPosting',
      headline: post.title,
      datePublished: post.published_at,
      dateModified: post.updated_at,
      author: { name: 'ScholarCal' },
      publisher: { '@type': 'Organization', name: 'ScholarCal' },
    })
  })

  it('TC-BLG-003-03: the index links the feed and has its own canonical', async () => {
    repo.listPage.mockResolvedValue({ posts: [], page: 1, totalPages: 0 })
    const { generateMetadata } = await import('../../app/(marketing)/blog/page')
    const first = await generateMetadata({ searchParams: Promise.resolve({}) })
    expect(first.alternates?.canonical).toBe('/blog')
    expect(first.alternates?.types).toHaveProperty('application/rss+xml')
    const second = await generateMetadata({ searchParams: Promise.resolve({ page: '2' }) })
    expect(second.alternates?.canonical).toBe('/blog?page=2')
  })
})

describe('blog markdown (BLG-004)', () => {
  it('TC-BLG-004-01: strips script tags and raw HTML, keeps markdown formatting', async () => {
    const { renderBlogMarkdown } = await import('./markdown')
    const html = renderBlogMarkdown([
      '# Title',
      '',
      'Hello **bold** and [docs](https://scholarcal.com/docs).',
      '',
      '<script>alert("x")</script>',
      '',
      'Inline <img src=x onerror="alert(1)"> tag.',
    ].join('\n'))
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toMatch(/<img[^>]*onerror/i)
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<a href="https://scholarcal.com/docs">docs</a>')
    expect(html).toContain('<h2>Title</h2>')
    expect(html).not.toContain('<h1')
  })

  it('TC-BLG-004-02: drops javascript: and data: links and non-https images', async () => {
    const { renderBlogMarkdown } = await import('./markdown')
    const html = renderBlogMarkdown('[click](javascript:alert(1)) [d](data:text/html,x) ![pic](http://evil.test/a.png) ![ok](https://cdn.test/b.png)')
    expect(html).not.toMatch(/javascript:/i)
    expect(html).not.toMatch(/href="data:/i)
    expect(html).not.toContain('http://evil.test')
    expect(html).toContain('click')
    expect(html).toContain('<img src="https://cdn.test/b.png" alt="ok"')
  })
})
