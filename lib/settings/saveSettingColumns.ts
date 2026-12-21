import { SETTINGS_DEFAULTS } from './schema'

type SaveError = { code?: string; message?: string } | null

/**
 * Saves a few columns on the user's settings row, creating the row (with the
 * normal defaults) when the user has none yet. Settings rows are created
 * lazily by GET /api/settings, so a plain filtered update can match zero rows
 * and still "succeed"; callers would then report a value that was never
 * stored. Returns the database error, or `{ code: 'SETTINGS_ROW_MISSING' }`
 * when no row was written.
 */
export async function saveUserSettingColumns(db: any, userId: string, patch: Record<string, unknown>): Promise<{ error: SaveError }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const updated = await db.from('user_settings').update(patch).eq('user_id', userId).select('user_id')
    if (updated.error) return { error: updated.error }
    if (updated.data?.length) return { error: null }
    const inserted = await db.from('user_settings').insert({ user_id: userId, ...SETTINGS_DEFAULTS, ...patch }).select('user_id')
    if (!inserted.error && inserted.data?.length) return { error: null }
    // Another request created the row first: update it on the next pass.
    if (inserted.error?.code === '23505') continue
    return { error: inserted.error ?? { code: 'SETTINGS_ROW_MISSING', message: 'No settings row was saved' } }
  }
  return { error: { code: 'SETTINGS_ROW_MISSING', message: 'No settings row was saved' } }
}
