import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: vi.fn(),
  ensureFreshToken: vi.fn(),
  writeEventToGoogle: vi.fn(),
  pollMeetStatus: vi.fn(),
}))

vi.mock('@/lib/notifications/reminderQueue', () => ({
  syncEventReminderQueue: vi.fn(async () => ({ created: 0, cancelled_only: true, reason: 'no_schedule' })),
}))

import { commitEvent } from './commitEvent'
import {
  getGoogleConnection,
  ensureFreshToken,
  writeEventToGoogle,
  pollMeetStatus,
} from '@/lib/integrations/google'

const mockGetGoogleConnection = vi.mocked(getGoogleConnection)
const mockEnsureFreshToken = vi.mocked(ensureFreshToken)
const mockWriteEventToGoogle = vi.mocked(writeEventToGoogle)
const mockPollMeetStatus = vi.mocked(pollMeetStatus)

const BASE_PAYLOAD = {
  userId: 'user-1',
  title: 'Team Sync',
  start_time: '2026-03-10T14:00:00.000Z',
  end_time: '2026-03-10T15:00:00.000Z',
  description: 'Weekly sync',
  location: 'Remote',
  source: 'ai',
}

function createSupabaseMock() {
  const created = {
    id: 'ue-1',
    title: BASE_PAYLOAD.title,
    description: BASE_PAYLOAD.description,
    start_time: BASE_PAYLOAD.start_time,
    end_time: BASE_PAYLOAD.end_time,
    status: 'confirmed',
  }

  const userEventsUpdateEq = vi.fn().mockResolvedValue({ error: null })
  const eventLinksInsert = vi.fn().mockResolvedValue({ error: null })
  const auditInsert = vi.fn().mockResolvedValue({ error: null })

  const from = vi.fn((table: string) => {
    if (table === 'user_events') {
      const b: any = {
        select: vi.fn(() => b),
        eq: vi.fn(() => b),
        in: vi.fn(() => b),
        or: vi.fn(() => b),
        lt: vi.fn(() => b),
        gt: vi.fn(() => b),
        then: (resolve: (v: any) => void) =>
          Promise.resolve({ data: [], error: null }).then(resolve),
        insert: vi.fn(() => ({
          select: vi.fn(() => ({
            single: vi.fn(async () => ({ data: created, error: null })),
          })),
        })),
        update: vi.fn(() => ({
          eq: userEventsUpdateEq,
        })),
      }
      return b
    }

    if (table === 'event_links') {
      return { insert: eventLinksInsert }
    }

    if (table === 'audit_events') {
      return { insert: auditInsert }
    }

    return {}
  })

  return {
    supabase: { from } as unknown as SupabaseClient<Database>,
    spies: { from, userEventsUpdateEq, eventLinksInsert, auditInsert },
  }
}

describe('commitEvent conferencing integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('creates Google Meet link and stores conferencing metadata', async () => {
    const { supabase, spies } = createSupabaseMock()

    mockGetGoogleConnection.mockResolvedValue({
      id: 'gconn-1',
      userId: 'user-1',
      accessToken: 'tok',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: null,
    })
    mockEnsureFreshToken.mockResolvedValue({
      id: 'gconn-1',
      userId: 'user-1',
      accessToken: 'tok2',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: null,
    })
    mockWriteEventToGoogle.mockResolvedValue({
      googleEventId: 'gev-1',
      htmlLink: 'https://calendar.google.com/e',
      calendarId: 'primary',
      conferencing: {
        type: 'meet',
        conferenceLink: 'https://meet.google.com/abc-defg-hij',
        conferenceId: 'abc-defg-hij',
        conferenceHostLink: null,
        conferenceMetadata: { requestId: 'req-1' },
        status: 'success',
        error: null,
      },
    })

    const result = await commitEvent(supabase, { ...BASE_PAYLOAD, addMeet: true })

    expect(result.success).toBe(true)
    if (!result.success) return

    expect(result.conferencing.type).toBe('meet')
    expect(result.conferencing.status).toBe('success')
    expect(spies.userEventsUpdateEq).toHaveBeenCalled()
    expect(spies.eventLinksInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_event_id: 'ue-1',
        external_event_id: 'gev-1',
        link_type: 'mirror',
      })
    )
  })

  it('handles pending Meet links by polling status', async () => {
    const { supabase } = createSupabaseMock()

    mockGetGoogleConnection.mockResolvedValue({
      id: 'gconn-1', userId: 'user-1', accessToken: 'tok', refreshToken: 'refresh', tokenExpiresAt: null, syncCursor: null,
    })
    mockEnsureFreshToken.mockResolvedValue({
      id: 'gconn-1', userId: 'user-1', accessToken: 'tok2', refreshToken: 'refresh', tokenExpiresAt: null, syncCursor: null,
    })
    mockWriteEventToGoogle.mockResolvedValue({
      googleEventId: 'gev-1',
      htmlLink: 'x',
      calendarId: 'primary',
      conferencing: {
        type: 'meet', conferenceLink: null, conferenceId: null, conferenceHostLink: null, conferenceMetadata: {}, status: 'pending', error: null,
      },
    })
    mockPollMeetStatus.mockResolvedValue({
      type: 'meet', conferenceLink: 'https://meet.google.com/final', conferenceId: 'final', conferenceHostLink: null, conferenceMetadata: {}, status: 'success', error: null,
    })

    const result = await commitEvent(supabase, { ...BASE_PAYLOAD, addMeet: true })

    expect(result.success).toBe(true)
    if (!result.success) return

    expect(mockPollMeetStatus).toHaveBeenCalledWith(expect.any(Object), 'primary', 'gev-1', 3, 800)
    expect(result.conferencing.conferenceLink).toBe('https://meet.google.com/final')
  })

  it('commits the event when a Zoom link cannot be created', async () => {
    // Previously asserted the stub's "not yet integrated". Zoom is implemented
    // now, and the property worth holding is the one that was always the point:
    // the event is what the user asked for and the link is a side effect, so a
    // Zoom failure must not fail the commit.
    const { supabase } = createSupabaseMock()

    const result = await commitEvent(supabase, { ...BASE_PAYLOAD, addZoom: true })

    expect(result.success).toBe(true)
    if (!result.success) return

    expect(result.conferencing.type).toBe('zoom')
    expect(result.conferencing.status).toBe('failed')
    expect(result.conferencing.error).not.toContain('Zoom not yet integrated')
  })
})
