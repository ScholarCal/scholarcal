import type { Metadata } from 'next'
import { BLOG_ORIGIN, blogPostUrl, type BlogPost, type BlogPostSummary } from './posts'

/** RSS 2.0 feed, post metadata and BlogPosting JSON-LD for the blog (BLG-003). */

export const BLOG_TITLE = 'ScholarCal Blog'
export const BLOG_DESCRIPTION =
  'Guides and news from ScholarCal, the calendar you and your AI agent both use.'
export const BLOG_FEED_URL = `${BLOG_ORIGIN}/blog/rss.xml`
export const BLOG_FEED_ALTERNATES = { 'application/rss+xml': [{ url: BLOG_FEED_URL, title: BLOG_TITLE }] }

const SOCIAL_IMAGE = '/images/brand/scholarcal-social-card.png?v=20260908a'

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export function buildBlogRss(posts: BlogPostSummary[], now = new Date()): string {
  const items = posts.map((post) => {
    const url = blogPostUrl(post.slug)
    const categories = (post.tags ?? []).map((tag) => `      <category>${escapeXml(tag)}</category>`)
    return [
      '    <item>',
      `      <title>${escapeXml(post.title)}</title>`,
      `      <link>${url}</link>`,
      `      <guid isPermaLink="true">${url}</guid>`,
      `      <pubDate>${new Date(post.published_at).toUTCString()}</pubDate>`,
      `      <description>${escapeXml(post.description)}</description>`,
      ...categories,
      '    </item>',
    ].join('\n')
  })
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${BLOG_TITLE}</title>`,
    `    <link>${BLOG_ORIGIN}/blog</link>`,
    `    <description>${escapeXml(BLOG_DESCRIPTION)}</description>`,
    '    <language>en-us</language>',
    `    <lastBuildDate>${now.toUTCString()}</lastBuildDate>`,
    `    <atom:link href="${BLOG_FEED_URL}" rel="self" type="application/rss+xml" />`,
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n')
}

export function blogPostMetadata(post: BlogPost): Metadata {
  const url = blogPostUrl(post.slug)
  const title = `${post.title} — ScholarCal`
  const images = [post.hero_image_url || SOCIAL_IMAGE]
  return {
    title,
    description: post.description,
    keywords: [post.keyword, ...(post.tags ?? [])].filter((k): k is string => Boolean(k)),
    alternates: { canonical: url, types: BLOG_FEED_ALTERNATES },
    openGraph: {
      type: 'article',
      title: post.title,
      description: post.description,
      url,
      siteName: 'ScholarCal',
      publishedTime: post.published_at,
      modifiedTime: post.updated_at,
      authors: [post.author],
      tags: post.tags ?? [],
      images,
    },
    twitter: { card: 'summary_large_image', title: post.title, description: post.description, images },
  }
}

export function blogPostJsonLd(post: BlogPost): Record<string, unknown> {
  const url = blogPostUrl(post.slug)
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.description,
    url,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    datePublished: post.published_at,
    dateModified: post.updated_at,
    author: post.author === 'ScholarCal'
      ? { '@type': 'Organization', name: 'ScholarCal', url: `${BLOG_ORIGIN}/` }
      : { '@type': 'Person', name: post.author },
    publisher: {
      '@type': 'Organization',
      name: 'ScholarCal',
      url: `${BLOG_ORIGIN}/`,
      logo: { '@type': 'ImageObject', url: `${BLOG_ORIGIN}/icon.png` },
    },
    ...(post.hero_image_url ? { image: post.hero_image_url } : {}),
    ...(post.keyword || post.tags?.length
      ? { keywords: [post.keyword, ...(post.tags ?? [])].filter(Boolean).join(', ') }
      : {}),
  }
}
