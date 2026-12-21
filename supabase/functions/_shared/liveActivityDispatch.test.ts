import { describe, expect, it, vi } from 'vitest'
import { LIVE_ACTIVITY_END_RETRY_MS, LIVE_ACTIVITY_START_LEASE_MS, bannerState, reconcileLiveActivities, startLiveActivity } from './liveActivityDispatch'

const now = Date.UTC(2026, 10, 20, 14, 45)
const startIso = new Date(Date.UTC(2026, 10, 20, 15, 0)).toISOString()
const reminder = (eventId: string, title = 'COP3410C Lecture') => ({
  user_id: 'u1', title: 'Reminder: ' + title, body: title + ' starts in 15 minutes.',
  payload: { kind: 'event_reminder', event_id: eventId, title, all_day: false, start_time: startIso, offset_minutes: 15 },
})

/** A tiny chainable fake of the tables the dispatch step reads and writes. */
type Lease = { until: string | null }
function fakeDb(tables: { settings?: unknown; tokens?: Array<{ token: string; kind: string; event_id?: string; synced_state?: string }>; tokensError?: boolean; settingsError?: boolean; userEvent?: unknown; externalEvent?: unknown; due?: unknown[]; lease?: Lease }) {
  const sessions = new Set<string>()
  const writes: Array<{ table: string; op: string; value: unknown }> = []
  const lease: Lease = tables.lease ?? { until: null }
  const from = (table: string) => {
    const filters: Record<string, unknown> = {}
    let upserted: any = null
    let updating: Record<string, unknown> | null = null
    let orFilter = ''
    const q: any = {
      // After update(), select() answers the atomic lease claim (or a plain update).
      select: () => {
        if (!updating) return q
        const value = updating
        return (async () => {
          if (typeof value.start_retry_lease_until === 'string') {
            const nowIso = orFilter.split('.lt.')[1]
            if (lease.until && nowIso && lease.until > nowIso) return { data: [], error: null }
            lease.until = value.start_retry_lease_until
          }
          return { data: [{ id: 's1' }], error: null }
        })()
      },
      order: () => q, is: () => q, lte: () => q, or: (filter: string) => { orFilter = filter; return q },
      eq: (column: string, value: unknown) => { filters[column] = value; return q },
      limit: async () => {
        if (table === 'live_activity_tokens' && tables.tokensError) return { data: null, error: { message: 'timeout' } }
        if (table === 'live_activity_tokens') return { data: (tables.tokens ?? []).filter((t) => t.kind === filters.kind && (!filters.event_id || t.event_id === filters.event_id)) }
        if (table === 'live_activity_sessions') return { data: tables.due ?? [] }
        return { data: [] }
      },
      maybeSingle: async () => (table === 'user_settings' && tables.settingsError
        ? { data: null, error: { message: 'timeout' } }
        : (table === 'user_events' || table === 'external_events') && tables.userEvent === 'error'
        ? { data: null, error: { message: 'timeout' } }
        : { data: table === 'user_settings' ? tables.settings ?? null : table === 'user_events' ? tables.userEvent ?? null : tables.externalEvent ?? null, error: null }),
      upsert: (value: any) => {
        writes.push({ table, op: 'upsert', value })
        upserted = sessions.has(value.dedupe_key) ? [] : [{ id: 's' + sessions.size }]
        sessions.add(value.dedupe_key)
        return { select: async () => ({ data: upserted, error: null }) }
      },
      update: (value: Record<string, unknown>) => {
        writes.push({ table, op: 'update', value })
        updating = value
        if ('start_retry_lease_until' in value && value.start_retry_lease_until === null) lease.until = null
        return q
      },
      delete: () => { writes.push({ table, op: 'delete', value: null }); return q },
    }
    return q
  }
  return { db: { from }, writes, lease }
}

describe('reminders-dispatch Live Activity steps (NTF-017)', () => {
  it('TC-NTF017-05: starts one banner per event start on each push-to-start token, deduping duplicate imports', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const { db } = fakeDb({ settings: { live_activity_countdown: true }, tokens: [{ token: 'aa', kind: 'push_to_start' }, { token: 'bb', kind: 'push_to_start' }] })
    expect(await startLiveActivity(db, send, reminder('personal-copy'), now)).toBe('started')
    expect(send).toHaveBeenCalledTimes(2)
    const [token, payload, expires] = send.mock.calls[0] as unknown as [string, any, number]
    expect(token).toBe('aa')
    expect(payload.aps.event).toBe('start')
    expect(payload.aps['content-state'].title).toBe('📚 COP3410C Lecture')
    expect(expires).toBe(Date.parse(startIso))
    // The same class from the shared "Hanna & Ethan" calendar: no second banner.
    expect(await startLiveActivity(db, send, reminder('shared-copy', 'COP3410C lecture'), now)).toBe('duplicate')
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('TC-NTF017-06: respects the banner setting, unticked calendars and devices without a token (iOS < 17.2)', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const off = fakeDb({ settings: { live_activity_countdown: false }, tokens: [{ token: 'aa', kind: 'push_to_start' }] })
    expect(await startLiveActivity(off.db, send, reminder('e1'), now)).toBe('skipped')
    const hidden = fakeDb({ settings: { companion_hidden_calendar_ids: ['external:google:ethan@gmail.com'] }, externalEvent: { provider: 'google', external_calendar_id: 'ethan@gmail.com' }, tokens: [{ token: 'aa', kind: 'push_to_start' }] })
    expect(await startLiveActivity(hidden.db, send, reminder('e1'), now)).toBe('skipped')
    const old = fakeDb({ settings: {}, tokens: [] })
    expect(await startLiveActivity(old.db, send, reminder('e1'), now)).toBe('no_tokens')
    expect(send).not.toHaveBeenCalled()
  })

  it('TC-NTF017-07: ends started banners with the activity update token and marks the session ended', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const { db, writes } = fakeDb({
      due: [{ id: 's1', user_id: 'u1', event_id: 'e1', title: '📚 Lecture', starts_at: startIso }],
      userEvent: { title: 'Lecture', start_time: startIso, status: 'confirmed' },
      tokens: [{ token: 'cc', kind: 'activity', event_id: 'e1' }, { token: 'dd', kind: 'activity', event_id: 'other' }],
    })
    expect(await reconcileLiveActivities(db, send, Date.parse(startIso))).toBe(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect((send.mock.calls[0] as unknown as [string, any])[0]).toBe('cc')
    expect((send.mock.calls[0] as unknown as [string, any])[1].aps.event).toBe('end')
    expect(writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { end_sent_at: startIso } })
  })

  it('TC-NTF017-09: a moved event updates the banner, a cancelled one ends it now, an unchanged future one is left alone', async () => {
    const later = new Date(Date.parse(startIso) + 30 * 60_000).toISOString()
    const session = { id: 's1', user_id: 'u1', event_id: 'e1', title: '📚 Lecture', starts_at: startIso }
    const tokens = [{ token: 'cc', kind: 'activity', event_id: 'e1' }]
    const send = vi.fn(async () => ({ ok: true }))
    const moved = fakeDb({ due: [session], userEvent: { title: 'Lecture', start_time: later, status: 'confirmed' }, tokens })
    expect(await reconcileLiveActivities(moved.db, send, now)).toBe(1)
    const update = (send.mock.calls[0] as unknown as [string, any])[1]
    expect(update.aps.event).toBe('update')
    expect(update.aps['stale-date']).toBe(Date.parse(later) / 1000)
    expect(moved.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: expect.objectContaining({ starts_at: later, title: '📚 Lecture' }) })

    send.mockClear()
    const cancelled = fakeDb({ due: [session], userEvent: { title: 'Lecture', start_time: startIso, status: 'cancelled' }, tokens })
    expect(await reconcileLiveActivities(cancelled.db, send, now)).toBe(1)
    const cancelEnd = (send.mock.calls[0] as unknown as [string, any])[1]
    expect(cancelEnd.aps.event).toBe('end')
    // Gone now, not a minute after the old start.
    expect(cancelEnd.aps['dismissal-date']).toBe(Math.floor(now / 1000))

    send.mockClear()
    const renamed = fakeDb({ due: [session], userEvent: { title: 'Guest lecture', start_time: startIso, status: 'confirmed' }, tokens })
    expect(await reconcileLiveActivities(renamed.db, send, now)).toBe(1)
    expect((send.mock.calls[0] as unknown as [string, any])[1].aps['content-state'].title).toBe('📚 Guest lecture')

    send.mockClear()
    // Moved before the activity's update token arrived: the session follows the
    // event, and the device catches up when its token registers (TC-NTF017-20).
    const early = fakeDb({ due: [session], userEvent: { title: 'Lecture', start_time: later, status: 'confirmed' }, tokens: [] })
    await reconcileLiveActivities(early.db, send, now)
    expect(send).not.toHaveBeenCalled()
    expect(early.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: expect.objectContaining({ starts_at: later }) })

    send.mockClear()
    // A failed lookup is not a deletion: the banner is left as recorded.
    const lookupFailed = fakeDb({ due: [session], userEvent: 'error', tokens })
    expect(await reconcileLiveActivities(lookupFailed.db, send, now)).toBe(0)
    expect(send).not.toHaveBeenCalled()

    send.mockClear()
    const unchanged = fakeDb({ due: [session], userEvent: { title: 'Lecture', start_time: startIso, status: 'confirmed' }, tokens })
    expect(await reconcileLiveActivities(unchanged.db, send, now)).toBe(0)
    expect(send).not.toHaveBeenCalled()
    // Checked sessions are stamped so the next run starts with the least recently checked.
    expect(unchanged.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { reconciled_at: new Date(now).toISOString() } })
  })

  it('TC-NTF017-10: transient APNs failures are retried: the end is kept open, a failed start releases its reservation', async () => {
    const send = vi.fn(async () => ({ ok: false }))
    const session = { id: 's1', user_id: 'u1', event_id: 'e1', title: '📚 Lecture', starts_at: startIso }
    const end = fakeDb({ due: [session], userEvent: { title: 'Lecture', start_time: startIso, status: 'confirmed' }, tokens: [{ token: 'cc', kind: 'activity', event_id: 'e1' }] })
    await reconcileLiveActivities(end.db, send, Date.parse(startIso))
    expect(end.writes.filter((w) => w.table === 'live_activity_tokens' || (w.value as any)?.end_sent_at)).toEqual([])
    // Given up after the retry window.
    await reconcileLiveActivities(end.db, send, Date.parse(startIso) + LIVE_ACTIVITY_END_RETRY_MS)
    expect(end.writes).toContainEqual(expect.objectContaining({ table: 'live_activity_sessions', op: 'update' }))

    // A transient start failure keeps the reservation and is retried by reconciliation.
    const start = fakeDb({ settings: {}, tokens: [{ token: 'aa', kind: 'push_to_start' }] })
    expect(await startLiveActivity(start.db, send, reminder('e1'), now)).toBe('pending')
    expect(start.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { start_pending_tokens: ['aa'] } })
    expect(start.writes.filter((w) => w.op === 'delete')).toEqual([])
    // Only dead tokens: the reservation is released so a duplicate import can still start it.
    const dead = fakeDb({ settings: {}, tokens: [{ token: 'aa', kind: 'push_to_start' }] })
    expect(await startLiveActivity(dead.db, vi.fn(async () => ({ ok: false, retireToken: true })), reminder('e1'), now)).toBe('failed')
    expect(dead.writes).toContainEqual({ table: 'live_activity_sessions', op: 'delete', value: null })
  })

  it('TC-NTF017-14: partial start fan-out retries only the failed device, with the event as it is now, until it starts', async () => {
    const results: Record<string, { ok: boolean; retireToken?: boolean }> = { aa: { ok: true }, bb: { ok: false }, cc: { ok: false, retireToken: true } }
    const send = vi.fn(async (token: string) => results[token])
    const tokens = [{ token: 'aa', kind: 'push_to_start' }, { token: 'bb', kind: 'push_to_start' }, { token: 'cc', kind: 'push_to_start' }]
    const first = fakeDb({ settings: {}, tokens })
    expect(await startLiveActivity(first.db, send, reminder('e1'), now)).toBe('started')
    expect(first.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { start_pending_tokens: ['bb'] } })
    expect(first.writes).toContainEqual({ table: 'live_activity_tokens', op: 'update', value: { enabled: false } })
    expect(first.writes.find((w) => w.op === 'upsert')?.value).toMatchObject({ start_body: 'COP3410C Lecture starts in 15 minutes.' })

    // Next run: bb gets the start (aa does not get a second one).
    send.mockClear()
    results.bb = { ok: true }
    const session = { id: 's1', user_id: 'u1', event_id: 'e1', title: '📚 COP3410C Lecture', starts_at: startIso, start_pending_tokens: ['bb'], start_body: 'COP3410C Lecture starts in 15 minutes.' }
    const retry = fakeDb({ due: [session], userEvent: { title: 'COP3410C Lecture', start_time: startIso, status: 'confirmed' }, tokens })
    await reconcileLiveActivities(retry.db, send, now + 60_000)
    expect(send.mock.calls.map((call) => (call as unknown as [string])[0])).toEqual(['bb'])
    const payload = (send.mock.calls[0] as unknown as [string, any])[1]
    expect(payload.aps.event).toBe('start')
    expect(payload.aps['content-state'].title).toBe('📚 COP3410C Lecture')
    expect(retry.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { start_pending_tokens: [], start_retry_lease_until: null } })

    // Once the event has started, a pending start is dropped instead of sent.
    send.mockClear()
    const late = fakeDb({ due: [session], userEvent: { title: 'COP3410C Lecture', start_time: startIso, status: 'confirmed' }, tokens })
    await reconcileLiveActivities(late.db, send, Date.parse(startIso) + 60_000)
    expect(send.mock.calls.filter((call) => (call as unknown as [string, any])[1].aps.event === 'start')).toEqual([])
    expect(late.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { start_pending_tokens: [] } })
  })

  it('TC-NTF017-15: an end with no update token yet stays open for the retry window, so a late token still ends the banner', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const session = { id: 's1', user_id: 'u1', event_id: 'e1', title: '📚 Lecture', starts_at: startIso }
    const event = { title: 'Lecture', start_time: startIso, status: 'confirmed' }
    const noToken = fakeDb({ due: [session], userEvent: event, tokens: [] })
    await reconcileLiveActivities(noToken.db, send, Date.parse(startIso))
    expect(noToken.writes.filter((w) => (w.value as any)?.end_sent_at)).toEqual([])
    // The update token registers two minutes later: the end goes out and is recorded.
    const lateToken = fakeDb({ due: [session], userEvent: event, tokens: [{ token: 'cc', kind: 'activity', event_id: 'e1' }] })
    await reconcileLiveActivities(lateToken.db, send, Date.parse(startIso) + 120_000)
    expect((send.mock.calls[0] as unknown as [string, any])[1].aps.event).toBe('end')
    expect(lateToken.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { end_sent_at: new Date(Date.parse(startIso) + 120_000).toISOString() } })
    // Never registered: given up after the window.
    const never = fakeDb({ due: [session], userEvent: event, tokens: [] })
    const after = Date.parse(startIso) + LIVE_ACTIVITY_END_RETRY_MS
    await reconcileLiveActivities(never.db, send, after)
    expect(never.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { end_sent_at: new Date(after).toISOString() } })
  })

  it('TC-NTF017-18: a pending start is dropped when the banner was turned off or its calendar unticked, and kept when tokens cannot be read', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const session = { id: 's1', user_id: 'u1', event_id: 'e1', title: '📚 Lecture', starts_at: startIso, start_pending_tokens: ['bb'], start_body: 'Lecture starts in 15 minutes.' }
    const event = { title: 'Lecture', start_time: startIso, status: 'confirmed' }
    const tokens = [{ token: 'bb', kind: 'push_to_start' }]
    const off = fakeDb({ due: [session], userEvent: event, tokens, settings: { live_activity_countdown: false } })
    await reconcileLiveActivities(off.db, send, now)
    const hidden = fakeDb({ due: [session], userEvent: undefined, externalEvent: { ...event, provider: 'google', external_calendar_id: 'ethan@gmail.com' }, tokens,
      settings: { companion_hidden_calendar_ids: ['external:google:ethan@gmail.com'] } })
    await reconcileLiveActivities(hidden.db, send, now)
    expect(send).not.toHaveBeenCalled()
    for (const fake of [off, hidden]) expect(fake.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { start_pending_tokens: [], start_retry_lease_until: null } })
    // A failed token lookup is not "no devices": the pending start stays.
    const flaky = fakeDb({ due: [session], userEvent: event, tokens, tokensError: true })
    await reconcileLiveActivities(flaky.db, send, now)
    expect(send).not.toHaveBeenCalled()
    expect(flaky.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { start_pending_tokens: ['bb'], start_retry_lease_until: null } })
  })

  it('TC-NTF017-19: overlapping dispatch runs never both retry the same pending start (lease), and an expired lease is taken over', async () => {
    let release!: () => void
    const paused = new Promise<void>((resolve) => { release = resolve })
    const send = vi.fn(async (_token: string, payload: any) => { if (payload.aps.event === 'start') await paused; return { ok: true } })
    const session = { id: 's1', user_id: 'u1', event_id: 'e1', title: '📚 Lecture', starts_at: startIso, start_pending_tokens: ['bb'], start_body: 'Lecture starts in 15 minutes.' }
    const event = { title: 'Lecture', start_time: startIso, status: 'confirmed' }
    const tokens = [{ token: 'bb', kind: 'push_to_start' }]
    const lease: Lease = { until: null }
    const first = fakeDb({ due: [session], userEvent: event, tokens, lease })
    const second = fakeDb({ due: [session], userEvent: event, tokens, lease })
    const running = reconcileLiveActivities(first.db, send, now)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await reconcileLiveActivities(second.db, send, now + 30_000)
    release()
    await running
    expect(send.mock.calls.filter((call) => (call[1] as any).aps.event === 'start')).toHaveLength(1)
    // A run that died holding the lease does not block retries forever.
    lease.until = new Date(now).toISOString()
    const later = fakeDb({ due: [session], userEvent: event, tokens, lease })
    await reconcileLiveActivities(later.db, vi.fn(async () => ({ ok: true })), now + LIVE_ACTIVITY_START_LEASE_MS)
    expect(later.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { start_pending_tokens: [], start_retry_lease_until: null } })
  })

  it('TC-NTF017-20: a phone that registers its update token after a reschedule still gets the update; confirmed devices are not re-sent', async () => {
    const later = new Date(Date.parse(startIso) + 30 * 60_000).toISOString()
    const send = vi.fn(async () => ({ ok: true }))
    const started = bannerState('📚 Lecture', Date.parse(startIso))
    const moved = bannerState('📚 Lecture', Date.parse(later))
    // Phone A got the move; the session already follows the event.
    const session = { id: 's1', user_id: 'u1', event_id: 'e1', title: '📚 Lecture', starts_at: later, start_state: started }
    const event = { title: 'Lecture', start_time: later, status: 'confirmed' }
    const phoneB = fakeDb({ due: [session], userEvent: event, tokens: [
      { token: 'aa', kind: 'activity', event_id: 'e1', synced_state: moved },
      { token: 'bb', kind: 'activity', event_id: 'e1' },
    ] })
    expect(await reconcileLiveActivities(phoneB.db, send, now)).toBe(1)
    expect(send.mock.calls.map((call) => (call as unknown as [string])[0])).toEqual(['bb'])
    expect((send.mock.calls[0] as unknown as [string, any])[1].aps.event).toBe('update')
    expect(phoneB.writes).toContainEqual({ table: 'live_activity_tokens', op: 'update', value: { synced_state: moved } })
    // Both confirmed: nothing to send.
    send.mockClear()
    const settled = fakeDb({ due: [session], userEvent: event, tokens: [
      { token: 'aa', kind: 'activity', event_id: 'e1', synced_state: moved },
      { token: 'bb', kind: 'activity', event_id: 'e1', synced_state: moved },
    ] })
    expect(await reconcileLiveActivities(settled.db, send, now)).toBe(0)
    expect(send).not.toHaveBeenCalled()
  })

  it('TC-NTF017-23: unreadable settings keep pending starts, and an unreadable event never pushes a stale state over a newer one', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const session = { id: 's1', user_id: 'u1', event_id: 'e1', title: '📚 Lecture', starts_at: startIso, start_pending_tokens: ['bb'], start_body: 'Lecture starts in 15 minutes.' }
    const settingsDown = fakeDb({ due: [session], userEvent: { title: 'Lecture', start_time: startIso, status: 'confirmed' }, tokens: [{ token: 'bb', kind: 'push_to_start' }], settingsError: true })
    await reconcileLiveActivities(settingsDown.db, send, now)
    expect(send).not.toHaveBeenCalled()
    expect(settingsDown.writes).toContainEqual({ table: 'live_activity_sessions', op: 'update', value: { start_pending_tokens: ['bb'], start_retry_lease_until: null } })

    // 15:00 moved to 15:30: phone A confirmed 15:30, phone B failed, so the session still says 15:00.
    const later = new Date(Date.parse(startIso) + 30 * 60_000).toISOString()
    const partial = { id: 's1', user_id: 'u1', event_id: 'e1', title: '📚 Lecture', starts_at: startIso, start_state: bannerState('📚 Lecture', Date.parse(startIso)) }
    const lookupDown = fakeDb({ due: [partial], userEvent: 'error', tokens: [
      { token: 'aa', kind: 'activity', event_id: 'e1', synced_state: bannerState('📚 Lecture', Date.parse(later)) },
      { token: 'bb', kind: 'activity', event_id: 'e1' },
    ] })
    await reconcileLiveActivities(lookupDown.db, send, now)
    expect(send).not.toHaveBeenCalled()
  })
})
