import { existsSync, readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import LearnIndex from '../../app/(marketing)/learn/page'
import Reader, { generateStaticParams } from '../../app/(marketing)/learn/[slug]/page'
import sitemap from '../../app/sitemap'
import { MarketingFooter } from '../../src/components/marketing/MarketingFooter'
import { lessons, previews } from './library'
import { filterLessons } from './filter'
import { generateMetadata } from '../../app/(marketing)/learn/[slug]/page'
import { voiceScripts } from './voice'

describe('LRN-001: public learning library', () => {
  it('links to Learn from the shared navigation and footer', () => {
    expect(readFileSync('src/components/marketing/MarketingHeader.tsx', 'utf8')).toContain("href: '/learn'")
    expect(readFileSync('src/components/marketing/MarketingHeader.tsx', 'utf8')).toContain("href: '/blog'")
    expect(renderToStaticMarkup(<MarketingFooter />)).toContain('href="/learn"')
  })

  it('renders and indexes a single link per lesson with a working cover', async () => {
    const html = renderToStaticMarkup(<LearnIndex />)
    const paths = (await sitemap()).map(entry => new URL(entry.url).pathname)
    expect(paths).toContain('/learn')
    expect(new Set(lessons.map(({ slug }) => slug)).size).toBe(lessons.length)
    expect(generateStaticParams()).toEqual(lessons.map(({ slug }) => ({ slug })))
    for (const { slug, image } of previews) {
      expect(paths).toContain('/learn/' + slug)
      expect(html.split('href="/learn/' + slug + '"')).toHaveLength(2)
      if (image) expect(existsSync('public' + image), image).toBe(true)
    }
  })

  it('returns a 404 for an unpublished slug', async () => {
    await expect(Reader({ params: Promise.resolve({ slug: 'missing' }) })).rejects.toThrow(/404/)
  })
})

describe('LRN-002: illustrations and reading paths', () => {
  it('matches trimmed, case-insensitive queries within the chosen format', () => {
    expect(filterLessons(previews, 'all', '  ')).toEqual(previews)
    expect(filterLessons(previews, 'guide', '  A2a ')).toContainEqual(expect.objectContaining({ slug: 'agent-to-agent' }))
    const articles = filterLessons(previews, 'article', 'A2A')
    expect(articles.map(({ slug }) => slug)).not.toContain('agent-to-agent')
    expect(articles.every(({ kind }) => kind === 'article')).toBe(true)
    expect(filterLessons(previews, 'all', 'blockchain')).toContainEqual(expect.objectContaining({ slug: 'how-blockchains-work' }))
    expect(filterLessons(previews, 'all', 'no such topic')).toEqual([])
  })

  it('orders lessons so a new reader meets each idea before the lessons that use it', () => {
    const at = (slug: string) => lessons.findIndex(lesson => lesson.slug === slug)
    expect(at('what-is-scholarcal')).toBe(0)
    for (const [first, later] of [
      ['scholarcal-for-students', 'student-tools'], ['student-tools', 'set-up-your-agent'],
      ['set-up-your-agent', 'agent-harnesses'], ['agent-harnesses', 'message-your-agent'],
      ['message-your-agent', 'agent-to-agent'], ['agent-to-agent', 'what-is-web3'],
      ['what-is-web3', 'what-is-blockchain'], ['what-is-blockchain', 'how-blockchains-work'],
      ['how-blockchains-work', 'digital-ownership'], ['digital-ownership', 'scholarcal-and-web3'],
      ['scholarcal-and-web3', 'build-with-us'],
    ]) {
      expect(at(first), first).toBeGreaterThanOrEqual(0)
      expect(at(first), `${first} before ${later}`).toBeLessThan(at(later))
    }
  })

  it('renders source links, step examples, copyable prompts and valid onward lessons', async () => {
    const slugs = lessons.map(({ slug }) => slug)
    expect(slugs).toEqual(expect.arrayContaining([
      'what-is-web3', 'how-blockchains-work', 'digital-ownership', 'web3-for-students',
      'set-up-your-agent', 'agent-harnesses', 'message-your-agent', 'agent-to-agent',
      'canvas-study-plan', 'syllabus-to-calendar',
    ]))
    for (const { slug, kind, sections } of lessons) {
      const html = renderToStaticMarkup(await Reader({ params: Promise.resolve({ slug }) }))
      expect(html.match(/<h1\b/g), slug).toHaveLength(1)
      const { image } = previews.find(item => item.slug === slug)!
      if (image) expect(html, slug).toContain('src="' + image + '"')
      for (const section of sections) expect(html).toContain(section.title)
      for (const [, target] of html.matchAll(/href="\/learn\/([\w-]+)/g)) expect(slugs).toContain(target)
      if (kind === 'article') expect(html).toContain('href="https://')
      else {
        expect(html, slug).toContain('Copy prompt')
        expect(html, slug).toContain('<figure')
      }
    }
  })
})

describe('LRN-003: search metadata and honest copy', () => {
  it('gives every lesson a unique title and a full-length search snippet', async () => {
    expect(new Set(lessons.map(({ title }) => title)).size).toBe(lessons.length)
    for (const { slug, title, description } of lessons) {
      expect(description.length, slug).toBeLessThanOrEqual(170)
      const meta = await generateMetadata({ params: Promise.resolve({ slug }) })
      expect(meta.title).toBe(title + ' | ScholarCal')
      expect(meta.openGraph).toMatchObject({ type: 'article', url: 'https://scholarcal.com/learn/' + slug })
      const html = renderToStaticMarkup(await Reader({ params: Promise.resolve({ slug }) }))
      expect(html).toContain('"@type":"Article"')
      expect(html).toContain('"@type":"BreadcrumbList"')
    }
  })

  it('contains no real contact details and claims no unreleased contract feature', () => {
    const copy = JSON.stringify([lessons, voiceScripts])
    expect(copy).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i)
    expect(copy).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b|task contract/i)
    // LRN-006: the owner allowed these two articles to discuss smart contracts.
    const mentions = lessons.filter(lesson => /smart contract/i.test(JSON.stringify([lesson, voiceScripts[lesson.slug]])))
    expect(mentions.map(({ slug }) => slug).sort()).toEqual(['build-with-us', 'what-is-blockchain'])
  })
})

describe('LRN-006: app screens and the invitation', () => {
  it('shows existing, described and captioned screens in the guides', async () => {
    const shown = lessons.filter(({ sections }) => sections.some(({ shot }) => shot))
    expect(shown.map(({ slug }) => slug).sort()).toEqual(lessons.filter(({ kind }) => kind === 'guide').map(({ slug }) => slug).sort())
    for (const { slug, sections } of shown) {
      const html = renderToStaticMarkup(await Reader({ params: Promise.resolve({ slug }) }))
      for (const { shot } of sections) {
        if (!shot) continue
        expect(existsSync('public' + shot.src), shot.src).toBe(true)
        expect(shot.alt.length, shot.src).toBeGreaterThan(30)
        expect(html).toContain(`src="${shot.src}"`)
        expect(html).toContain(shot.caption)
      }
    }
  })

  it('invites contributions and labels the agent work plans as plans', async () => {
    const html = renderToStaticMarkup(await Reader({ params: Promise.resolve({ slug: 'build-with-us' }) }))
    expect(html).toContain('href="https://github.com/ScholarCal/scholarcal/issues"')
    expect(html).toContain('pull request')
    expect(html).toContain('They aren’t available yet')
  })
})

describe('LRN-004: voice summaries', () => {
  it('has a recording and a visible transcript for every lesson, and never autoplays', async () => {
    expect(Object.keys(voiceScripts).sort()).toEqual(lessons.map(({ slug }) => slug).sort())
    for (const { slug } of lessons) {
      expect(existsSync(`public/audio/learn/${slug}.mp3`), slug).toBe(true)
      const html = renderToStaticMarkup(await Reader({ params: Promise.resolve({ slug }) }))
      expect(html).toContain('preload="none"')
      expect(html).toContain('Read the transcript')
      expect(html).not.toMatch(/autoplay/i)
    }
  })
})

describe('LRN-005: search goals', () => {
  it('gives every lesson its own target phrase', () => {
    const rows = [...readFileSync('docs/spec/learn.md', 'utf8').matchAll(/^\| ([a-z0-9-]+) \| ([^|]+) \| [^|]+ \|\r?$/gm)]
    expect(rows.map(row => row[1]).sort()).toEqual(lessons.map(({ slug }) => slug).sort())
    expect(new Set(rows.map(row => row[2])).size).toBe(lessons.length)
  })
})
