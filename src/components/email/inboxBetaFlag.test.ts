import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { fetchInboxBetaFlag, readInboxBetaFlag } from './inboxBetaFlag'

// SEC-009: inbox UI entry points render only for inbox beta users.
describe('inbox beta flag (SEC-009)', () => {
  it('TC-INBOXBETA-40: only an explicit capabilities.inboxBeta === true shows inbox UI', () => {
    expect(readInboxBetaFlag({ connections: [], capabilities: { inboxBeta: true } })).toBe(true)
    expect(readInboxBetaFlag({ connections: [], capabilities: { inboxBeta: false } })).toBe(false)
    expect(readInboxBetaFlag({ connections: [] })).toBe(false)
    expect(readInboxBetaFlag({ capabilities: { inboxBeta: 'true' } })).toBe(false)
    expect(readInboxBetaFlag(null)).toBe(false)
  })

  it('fails closed on request errors', async () => {
    expect(await fetchInboxBetaFlag(vi.fn(async () => new Response('{}', { status: 500 })) as any)).toBe(false)
    expect(await fetchInboxBetaFlag(vi.fn(async () => { throw new Error('offline') }) as any)).toBe(false)
    expect(await fetchInboxBetaFlag(vi.fn(async () => new Response(JSON.stringify({ capabilities: { inboxBeta: true } }))) as any)).toBe(true)
  })

  it('TC-INBOXBETA-41: the sidebar Email tasks menu renders nothing unless inboxBeta is true', () => {
    const source = readFileSync(join(process.cwd(), 'src/components/email/EmailTasksMenu.tsx'), 'utf8')
    expect(source).toContain('fetchInboxBetaFlag()')
    expect(source).toContain('useState(false)')
    expect(source).toMatch(/if \(!inboxBeta\) return null/)
  })
})
