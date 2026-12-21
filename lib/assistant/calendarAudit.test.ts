import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { rowQuery } from './testing/rowQuery'
import { scopeOwnerCommitmentRead } from './ownerCommitments'
import { SupabaseAssistantEventReader } from './eventContext/supabaseEventReader'
import { NamedSpanEventSelector } from './eventContext/selectors'
import { refreshMicrosoftToken } from '../integrations/microsoft'
import * as health from '../integrations/connectionStatus'

// #157–159 are sibling PRs. Force these contracts on pre-fix revisions for
// red replay. Enable automatically as the sibling features land.
// Use the spec, not exports under test, so reverting code cannot skip a test.
const matrix = readFileSync('docs/spec/acceptance-matrix.md', 'utf8')
const enabled = (id: string) => process.env.ASSISTANT_AUDIT === '1' || matrix.includes('| ' + id + ' |')
const now = new Date('2026-12-19T12:00:00Z')
const day = (date: string) => ({ start_time: date + 'T12:00:00.000Z', end_time: date + 'T13:00:00.000Z' })
it.runIf(enabled('AST-035'))('AST-066 filters before taking the first commitment', async () => {
  const rows = ['cancelled', 'canceled', null, 'confirmed'].map((status, i) =>
    ({ status, id: String(i), user_id: 'owner', ...day('2026-12-' + (20 + i)) }))
  rows.unshift({ ...rows[0], status: 'confirmed', user_id: 'other' })
  const query = () => scopeOwnerCommitmentRead(rowQuery(rows), 'owner')
  const { data } = await query().order('start_time').limit(1)
  expect(data.map(r => r.id)).toEqual(['2'])
  expect((await new SupabaseAssistantEventReader(() => rowQuery(rows).eq('user_id', 'owner')).nearby(now)).map(r => r.id)).toEqual(['2', '3'])
})
describe.runIf(enabled('AST-036'))('named reads', () => {
  it.each([['AST-067', '2055-05-08', 1], ['AST-068', '2027-01-08', 501], ['AST-068', 'in January 2027', 501]] as const)('%s reads %s', async (_, date, count) => {
    const rows = Array.from({ length: count }, (_, i) => ({ id: String(i), title: 'Lab', ...day(date === 'in January 2027' ? '2027-01-08' : date) }))
    const reader = new SupabaseAssistantEventReader(() => rowQuery([...rows].reverse().concat({ id: 'outside', title: 'Lab', ...day('2025-01-01') })))
    const result = await new NamedSpanEventSelector(reader).select({ text: date, timezone: 'UTC', now })
    expect(result.events.map(e => e.id).sort()).toEqual(rows.map(r => r.id).sort())
    expect(result.coverage[0]).toMatchObject({ complete: true, count })
  })
})
describe.runIf(enabled('AST-042'))('AST-075 Outlook', () => {
  it('flags a September sync even when active', () => {
    const needsAttention = 'needsAttention' in health ? health.needsAttention as (status: string, at: string) => boolean : undefined
    expect(needsAttention?.('active', '2026-09-21T10:00:00Z')).toBe(true)
    expect(needsAttention?.('active', new Date().toISOString())).toBe(false)
  })
  it('records a rejected grant without expiring a concurrent reconnect', async () => {
    const rows = ['old', 'new'].map((access_token, i) => ({ id: String(i), status: 'active', access_token }))
    const db = { from: () => rowQuery(rows) } as unknown as Parameters<typeof refreshMicrosoftToken>[0]
    vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_grant' }, { status: 400 }))
    try {
      for (const { id } of rows) await expect(refreshMicrosoftToken(db, {
        id, userId: 'owner', accessToken: 'old', refreshToken: 'r', tokenExpiresAt: null, tenantId: null, syncCursor: null,
      })).rejects.toThrow('MICROSOFT_AUTH_EXPIRED')
      expect(rows[1].status).toBe('active')
      expect(rows[0]).toMatchObject({ status: 'expired', last_sync_error: 'invalid_grant' })
    } finally { vi.unstubAllGlobals() }
  })
})
