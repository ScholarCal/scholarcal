import { describe, expect, it, vi } from 'vitest'
import { answerCanvasHelp, isCanvasHelpRequest } from './canvasHelp'

function dbFor(feeds: any[], integration: any = null) {
  const queries: any[] = []
  return { queries, from(table: string) {
    const builder: any = { select: () => builder, in: () => builder,
      eq: (field: string, value: unknown) => { queries.push({ table, field, value }); return builder },
      maybeSingle: async () => ({ data: integration, error: null }),
      then: (resolve: any) => Promise.resolve(table === 'calendar_subscription_events' ? { count: 65, error: null } : { data: feeds, error: null }).then(resolve) }
    return builder
  } }
}

describe('Canvas help grounded in account state', () => {
  it('recognizes the recorded complaint without intercepting scheduling requests', () => {
    expect(isCanvasHelpRequest('why arent all of my assignments uploaded here from canvas')).toBe(true)
    expect(isCanvasHelpRequest('how do i link my canvas to this?')).toBe(true)
    expect(isCanvasHelpRequest('schedule study time for my Canvas assignments')).toBe(false)
  })
  it('gives the actual feed setup steps, without claiming a school-password login exists', async () => {
    const db = { from: vi.fn() }
    const answer = await answerCanvasHelp(db, 'user-1', 'how do i link my canvas to this?')
    expect(answer).toContain('Calendar → Calendar Feed')
    expect(answer).toContain('paste it there')
    expect(answer).toContain('https://scholarcal.com/help#canvas')
    expect(db.from).not.toHaveBeenCalled()
  })
  it('recognizes a custom-domain Canvas feed stored with the generic ical hint', async () => {
    const db = dbFor([{ id: 'feed-1', name: 'Canvas', provider_hint: 'ical', enabled: true, last_error: null }])
    const answer = await answerCanvasHelp(db, 'user-1', 'why are Canvas assignments missing?')
    expect(answer).toContain('65 entries')
    expect(answer).toContain('does not give ScholarCal access to every course assignment')
    expect(db.queries.filter(q => q.field === 'user_id')).toHaveLength(3)
    expect(db.queries.filter(q => q.field === 'user_id').every(q => q.value === 'user-1')).toBe(true)
  })
  it('distinguishes failed syncs, paused feeds and no connection', async () => {
    expect(await answerCanvasHelp(dbFor([{ id: 'f', name: 'Canvas', enabled: true, last_error: 'private upstream error' }]), 'u', 'missing Canvas assignments')).toContain('latest sync failed')
    expect(await answerCanvasHelp(dbFor([{ id: 'f', name: 'Canvas', enabled: false }]), 'u', 'missing Canvas assignments')).toContain('paused')
    expect(await answerCanvasHelp(dbFor([]), 'u', 'missing Canvas assignments')).toContain('could not find an active Canvas connection')
  })
})
