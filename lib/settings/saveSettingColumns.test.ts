import { describe, expect, it, vi } from 'vitest'
import { saveUserSettingColumns } from './saveSettingColumns'
import { SETTINGS_DEFAULTS } from './schema'

function fakeDb(rows: Array<Record<string, unknown>>, opts: { insertError?: unknown; raceOnce?: boolean } = {}) {
  let raced = false
  const inserts: unknown[] = []
  const from = vi.fn(() => ({
    update: (patch: Record<string, unknown>) => ({
      eq: (_c: string, userId: string) => ({
        select: async () => {
          const hit = rows.filter((row) => row.user_id === userId)
          hit.forEach((row) => Object.assign(row, patch))
          return { data: hit.map((row) => ({ user_id: row.user_id })), error: null }
        },
      }),
    }),
    insert: (value: Record<string, unknown>) => ({
      select: async () => {
        inserts.push(value)
        if (opts.raceOnce && !raced) { raced = true; rows.push({ user_id: value.user_id }); return { data: null, error: { code: '23505', message: 'duplicate key' } } }
        if (opts.insertError) return { data: null, error: opts.insertError }
        rows.push({ ...value })
        return { data: [{ user_id: value.user_id }], error: null }
      },
    }),
  }))
  return { db: { from }, rows, inserts }
}

describe('saveUserSettingColumns', () => {
  it('TC-SET-ROW-01: updates an existing row, creates a missing one with defaults, survives a creation race, and never reports an unsaved value', async () => {
    const existing = fakeDb([{ user_id: 'u1', live_activity_countdown: true, timezone: 'America/New_York' }])
    expect(await saveUserSettingColumns(existing.db, 'u1', { live_activity_countdown: false })).toEqual({ error: null })
    expect(existing.rows[0]).toMatchObject({ live_activity_countdown: false, timezone: 'America/New_York' })
    expect(existing.inserts).toEqual([])

    const missing = fakeDb([])
    expect(await saveUserSettingColumns(missing.db, 'u2', { live_activity_countdown: false })).toEqual({ error: null })
    expect(missing.rows).toEqual([{ user_id: 'u2', ...SETTINGS_DEFAULTS, live_activity_countdown: false }])

    const race = fakeDb([], { raceOnce: true })
    expect(await saveUserSettingColumns(race.db, 'u3', { companion_hidden_calendar_ids: ['a'] })).toEqual({ error: null })
    expect(race.rows).toEqual([{ user_id: 'u3', companion_hidden_calendar_ids: ['a'] }])

    const denied = fakeDb([], { insertError: { code: '42501', message: 'permission denied' } })
    expect((await saveUserSettingColumns(denied.db, 'u4', { live_activity_countdown: false })).error).toMatchObject({ code: '42501' })
  })
})
