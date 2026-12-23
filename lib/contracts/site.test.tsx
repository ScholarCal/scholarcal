import { createHash } from 'node:crypto'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { siteDocument } from './site'
import { ReportBody } from '@/components/contracts/ContractDetail'

const attack = '<img src=x onerror="x">&\''
const item = { name: attack, description: attack }
const site = {
  brand: attack,
  category: attack,
  headline: attack,
  intro: attack,
  callToAction: attack,
  sectionTitle: attack,
  footnote: attack,
  theme: 'forest',
  style: 'studio',
  motif: 'summit',
  items: [item, item],
}
const body = (patch = {}) => 'SCHOLARCAL-SITE-V1\n' + JSON.stringify({ ...site, ...patch })
const screen = (text: string, kind = 'deliver') =>
  renderToStaticMarkup(<ReportBody kind={kind} body={text} />)
it('TCT-022 escapes every field and isolates only deliveries', () => {
  const html = siteDocument(body())!
  expect(html.match(/&lt;img src=x onerror=&quot;x&quot;&gt;&amp;&#39;/g)?.length).toBeGreaterThanOrEqual(11)
  expect(html).not.toMatch(/<(img|script|form|link)/i)
  // The only link scrolls within the page.
  expect(html.match(/<a\b[^>]*>/g)).toEqual(['<a href="#details">'])
  expect(html).toContain('default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;')
  expect(screen(body())).toContain('sandbox=""')
  expect(screen(body())).toContain('Download index.html')
  expect(screen(body(), 'question')).not.toContain('<iframe')
})
it('TCT-022 falls back to text for malformed or out-of-bounds reports', () => {
  for (const text of [
    'SCHOLARCAL-SITE-V1\n{',
    ' ' + body(),
    body() + ' '.repeat(4000),
    ...[
      { extra: true },
      { brand: 'x'.repeat(57) },
      { theme: 'red' },
      { style: 'dark' },
      { motif: 'sun' },
      { items: [item] },
      { items: Array(7).fill(item) },
      { items: [item, { ...item, x: 1 }] },
      { items: [item, { ...item, name: 'x'.repeat(54) }] },
    ].map(body),
  ]) {
    expect(siteDocument(text)).toBeNull()
    expect(screen(text)).toContain('<bdi>')
    expect(screen(text)).not.toContain('<iframe')
  }
})
it('TCT-022 shows the same bytes the builder approved on the ScholarCal Node', () => {
  const digest = createHash('sha256')
  for (const theme of ['forest', 'cobalt', 'ink', 'clay', 'orchid', 'lagoon'])
    for (const style of ['studio', 'journal', 'modern'])
      for (const motif of ['summit', 'orbit', 'wave', 'city'])
        digest.update(siteDocument(body({ theme, style, motif, intro: '  Café & "clay" — 陶  ' }))!)
  expect(digest.digest('hex')).toBe('c21947d255b7cbc820fb5e847cf2002c4f8cb3da4f04bfc772054e8e7d2f3efd')
})
