import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { refreshMicrosoftToken } from './microsoft'
import { needsAttention } from './connectionStatus'
import { calendarHealthContext } from './calendarHealth'
import { calendarDiscoveryRow } from './types'
import { getCanvasConnection } from './canvas'

const read = (file: string) => readFileSync(file, 'utf8')
const connection = {
  id: 'i',
  userId: 'u',
  accessToken: 'old',
  refreshToken: 'r',
  tokenExpiresAt: null,
  tenantId: null,
  syncCursor: null,
}
function database(data: object = { id: 'i' }) {
  const q: any = { data, error: null, maybeSingle: async () => ({ data, error: null }) }
  for (const name of ['from', 'select', 'update', 'eq', 'upsert']) q[name] = vi.fn(() => q)
  return q
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(['rotated', undefined])('AST-040 keeps Microsoft token rotation %s', async (refresh_token) => {
  const db = database()
  vi.stubGlobal('fetch', async () => Response.json({ access_token: 'new', refresh_token }))
  expect((await refreshMicrosoftToken(db, connection)).refreshToken).toBe(refresh_token ?? 'r')
  if (refresh_token) expect(db.update.mock.calls[0][0].refresh_token).toBe(refresh_token)
  else expect(db.update.mock.calls[0][0]).not.toHaveProperty('refresh_token')
})
it.each(['invalid_grant', 'expired_token', 'revoked_token', 'temporarily_unavailable'])(
  'AST-041 handles %s',
  async (error) => {
    const db = database()
    vi.stubGlobal('fetch', async () =>
      Response.json({ error, error_description: 'private' }, { status: 400 })
    )
    await expect(refreshMicrosoftToken(db, connection)).rejects.toThrow()
    if (error === 'temporarily_unavailable') expect(db.update).not.toHaveBeenCalled()
    else {
      expect(db.update).toHaveBeenCalledWith({ status: 'expired', last_sync_error: error })
      expect(db.eq).toHaveBeenCalledWith('access_token', 'old')
    }
  }
)
it('AST-042 warns about stale and revoked sources without blaming a healthy Google grant', () => {
  const fresh = new Date().toISOString()
  const context = calendarHealthContext([
    { provider: 'google', status: 'active', last_sync_at: fresh },
    {
      provider: 'microsoft',
      status: 'active',
      last_sync_at: new Date(Date.now() - 61 * 60_000).toISOString(),
    },
    { provider: 'canvas', status: 'revoked', last_sync_at: fresh },
  ])
  expect(context).toContain('Outlook')
  expect(context).toContain('Canvas')
  expect(context).not.toContain('Google')
  expect(needsAttention('expired', fresh)).toBe(true)
  expect(needsAttention('active', null)).toBe(true)
  expect(read('app/api/assistant/schedule/route.ts')).toContain('await loadCalendarHealth')
  expect(read('src/components/integrations/MicrosoftConnectionCard.tsx')).toContain('Reconnect Outlook')
  expect(read('src/components/settings/IntegrationsSettings.tsx')).toContain('Reconnect Canvas')
  for (const label of ['Reconnect Outlook', 'Reconnect Canvas']) {
    expect(read('mobile/src/screens/SettingsScreen.tsx')).toContain(label)
  }
})
it('AST-043 schedules each active integration through Vault', () => {
  const sql = read('supabase/migrations/20261219110000_calendar_sync_health.sql')
  for (const part of [
    '*/30 * * * *',
    'subscription_sync_key',
    "status = 'active'",
    "'google', 'microsoft', 'canvas'",
    'net.http_post',
    'integrationId',
  ])
    expect(sql).toContain(part)
})
it('AST-044 refreshes OAuth before listing courses and keeps a nonrotated refresh token', async () => {
  vi.stubEnv('CANVAS_OAUTH_CLIENT_ID', 'id')
  vi.stubEnv('CANVAS_OAUTH_CLIENT_SECRET', 'secret')
  const db = database({
    id: 'i',
    user_id: 'u',
    canvas_domain: 'school.instructure.com',
    access_token: 'old',
    refresh_token: 'r',
    token_expires_at: '2020-01-01',
  })
  vi.stubGlobal('fetch', async () => Response.json({ access_token: 'fresh', expires_in: 3600 }))
  expect((await getCanvasConnection(db, 'u'))?.accessToken).toBe('fresh')
  expect(db.update.mock.calls[0][0].refresh_token).toBe('r')
})
it.each([400, 503])('AST-041 distinguishes rejected Canvas refresh from outage (%s)', async (status) => {
  vi.stubEnv('CANVAS_OAUTH_CLIENT_ID', 'id')
  vi.stubEnv('CANVAS_OAUTH_CLIENT_SECRET', 'secret')
  const db = database({
    id: 'i',
    user_id: 'u',
    canvas_domain: 'canvas.fau.edu',
    access_token: 'old',
    refresh_token: 'r',
    token_expires_at: '2020-01-01',
  })
  vi.stubGlobal('fetch', async () =>
    Response.json({ error: status === 400 ? 'invalid_grant' : 'unavailable' }, { status })
  )
  if (status === 400) {
    expect(await getCanvasConnection(db, 'u')).toBeNull()
    expect(db.update).toHaveBeenCalledWith({ status: 'expired', last_sync_error: 'invalid_grant' })
  } else {
    await expect(getCanvasConnection(db, 'u')).rejects.toThrow('503')
    expect(db.update).not.toHaveBeenCalled()
  }
})

it('AST-043 preserves calendar IDs and preferences on repeated discovery', () => {
  const row = calendarDiscoveryRow({
    id: 'random',
    externalId: 'course_1',
    userId: 'owner',
    connectionId: 'connection',
    contextCode: 'course_1',
    name: 'Course',
    color: null,
    isPrimary: false,
    isReadOnly: true,
    createdAt: 'today',
    updatedAt: 'today',
  })
  expect(row).toMatchObject({ connection_id: 'connection', external_id: 'course_1' })
  for (const key of ['id', 'created_at', 'sync_enabled']) expect(row).not.toHaveProperty(key)
})
