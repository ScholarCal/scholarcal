import { rowQuery } from './testing/rowQuery'
import { describe, expect, it } from 'vitest'
import { loadRelevantAssistantEvents } from './relevantEvents'

type Row = { status?: string; id: string; start_time: string }

const fakeQuery = (rows: Row[]) => () => rowQuery(rows)

const NOW = new Date('2026-11-19T12:00:00Z')
const day = (offset: number, id: string): Row => ({
  id,
  start_time: new Date(NOW.getTime() + offset * 86_400_000).toISOString(),
})

describe('loadRelevantAssistantEvents', () => {
  it('AST-035 filters both spellings before recent and upcoming limits', async () => {
    const rows = [day(-2, 'before'), { ...day(-1, 'gone'), status: 'cancelled' },
      { ...day(1, 'removed'), status: 'canceled' }, day(2, 'after')]
    const { data } = await loadRelevantAssistantEvents<Row>(fakeQuery(rows), { now: NOW, recentLimit: 1, upcomingLimit: 1 })
    expect(data.map(row => row.id)).toEqual(['before', 'after'])
  })

  it('TC-AST-CTX-1: a busy past month does not crowd every upcoming event out of the cap', async () => {
    // 170 events in the last 30 days, like the owner's account, plus a class tomorrow.
    const past = Array.from({ length: 170 }, (_, index) => day(-29 + index * (29 / 170), `past-${index}`))
    const rows = [...past, day(1, 'class-tomorrow'), day(14, 'trip')]

    const { data } = await loadRelevantAssistantEvents<Row>(fakeQuery(rows), { now: NOW })
    const ids = data.map((row) => row.id)

    expect(ids).toContain('class-tomorrow')
    expect(ids).toContain('trip')
    expect(data.length).toBeLessThanOrEqual(50)
  })

  it('TC-AST-CTX-2: keeps the most recent past events, not the oldest, and returns them in order', async () => {
    const rows = [day(-20, 'old'), day(-2, 'two-days-ago'), day(-1, 'yesterday'), day(3, 'soon')]

    const { data } = await loadRelevantAssistantEvents<Row>(fakeQuery(rows), { now: NOW, recentLimit: 2 })

    expect(data.map((row) => row.id)).toEqual(['two-days-ago', 'yesterday', 'soon'])
  })
})

it('AST-035 excludes stale and canceled rows in each connected schedule query', async () => {
  const { readFileSync } = await import('node:fs')
  const route = readFileSync('app/api/assistant/schedule/route.ts', 'utf8')
  const reads = route.split(".from('external_events')").slice(1)
  expect(reads.length).toBeGreaterThan(0)
  for (const read of reads) {
    expect(read.slice(0, 350)).toMatch(/\.eq\('is_stale', false\)\s*\.or\(ACTIVE_EVENT_FILTER\)/)
  }
})
