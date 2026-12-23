import { expect, it, vi } from 'vitest'
import { ProductSearch, cited, plans } from './product'
import { PLAN_CATALOG } from '@/lib/billing/planCatalog'
import { corpus } from '../../scripts/productSources'

it('MKT-001 isolates private rows and makes one hybrid call per cold turn', async () => {
  const embed = vi.fn(async () => [Array(1536).fill(0)])
  const row = {
    source_type: 'product',
    source_id: '/product',
    content: 'Calendars sync',
    metadata: { title: 'Product' },
    score: 0.8,
  }
  const rpc = vi.fn(async () => ({
    data: [row, { ...row, source_type: 'email', content: 'private' }, { ...row, source_id: '/admin' }],
  }))
  const search = new ProductSearch(rpc, { model: 'test', embed })
  const hits = await search.find('How do calendars sync?', 'v1')
  expect(rpc).toHaveBeenCalledOnce()
  expect(hits).toHaveLength(1)
  expect(cited('Calendars sync [M1]', hits)?.links).toEqual(['/product'])
  expect(cited('Sounds great [M8]', hits)).toBeNull()
  await search.find('How do calendars sync?', 'v1')
  expect(embed).toHaveBeenCalledOnce()
  await search.find('How do calendars sync?', 'v2')
  expect(embed).toHaveBeenCalledTimes(2)
})
it('MKT-001 still finds pages by any keyword when the embedding fails', async () => {
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ data: [] }))
  const embed = vi.fn(async () => {
    throw Error('timeout')
  })
  await new ProductSearch(rpc, { model: 'test', embed }).find('Can I import a -syllabus "PDF"?', 'v9')
  expect(rpc).toHaveBeenCalledExactlyOnceWith('search_scholarcal_product', {
    p_query: 'Can or I or import or a or syllabus or PDF',
    p_embedding: null,
  })
})
it('MKT-001 builds public material from tracked sources and current plan prices', () => {
  const rows = corpus()
  for (const id of [
    '/docs',
    '/docs/api',
    '/skill.md',
    '/openapi.yaml',
    '/product',
    '/changelog',
    '/help',
    '/pricing',
  ])
    expect(
      rows.some((r) => r.source_id === id),
      id,
    ).toBe(true)
  expect(plans()).toContain(String(PLAN_CATALOG.pro.monthlyPrice))
  expect(rows.map((r) => r.content).join(' ')).not.toMatch(/process\.env|SERVICE_ROLE|BEGIN PRIVATE KEY/)
})
