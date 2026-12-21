import { describe, expect, it, vi } from 'vitest'

const { resolveGoogleAgentAccess } = vi.hoisted(() => ({ resolveGoogleAgentAccess: vi.fn() }))
vi.mock('@/lib/integrations/googleMcp/access', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/integrations/googleMcp/access')>(),
  resolveGoogleAgentAccess,
}))

import { GoogleAgentConsentRequiredError } from '@/lib/integrations/googleMcp/access'
import { runAsAgent } from '@/lib/integrations/googleMcp/origin'
import { chooseCalendarDestinations, createProviderReplicas } from './providerDestinations'

const rows = [
  {
    id: 'google-primary', connection_id: 'g', external_id: 'primary', name: 'Google Primary',
    is_primary: true, is_read_only: false, sync_enabled: true, is_write_default: false,
    calendar_integrations: { provider: 'google', status: 'active' },
  },
  {
    id: 'outlook-default', connection_id: 'm', external_id: 'calendar', name: 'Outlook',
    is_primary: true, is_read_only: false, sync_enabled: true, is_write_default: true,
    calendar_integrations: [{ provider: 'microsoft', status: 'active' }],
  },
  {
    id: 'caldav-primary', connection_id: 'c', external_id: 'https://cal.example.com/calendars/user/', name: 'CalDAV',
    is_primary: false, is_read_only: false, sync_enabled: true, is_write_default: false,
    calendar_integrations: { provider: 'caldav', status: 'active' },
  },
  {
    id: 'readonly', connection_id: 'g', external_id: 'holidays', name: 'Holidays',
    is_primary: false, is_read_only: true, sync_enabled: true, is_write_default: true,
    calendar_integrations: { provider: 'google', status: 'active' },
  },
]

describe('calendar destination resolution', () => {
  it('honors explicit calendar IDs and reports unavailable IDs', () => {
    const result = chooseCalendarDestinations(rows, { calendarIds: ['google-primary', 'readonly'] })
    expect(result.mode).toBe('explicit_calendars')
    expect(result.calendars.map((calendar) => calendar.id)).toEqual(['google-primary'])
    expect(result.warnings).toHaveLength(1)
    expect(result.unsatisfiedDestinationCount).toBe(1)
  })

  it('chooses one deterministic calendar for each explicit provider', () => {
    const result = chooseCalendarDestinations(rows, { providers: ['google', 'microsoft', 'caldav'] })
    expect(result.calendars.map((calendar) => calendar.id)).toEqual(['google-primary', 'outlook-default', 'caldav-primary'])
  })

  it('uses saved defaults and otherwise stays ScholarCal-only', () => {
    expect(chooseCalendarDestinations(rows, {}).calendars.map((calendar) => calendar.id))
      .toEqual(['outlook-default'])
    expect(chooseCalendarDestinations(rows.map((row) => ({ ...row, is_write_default: false })), {}).mode)
      .toBe('scholarcal_only')
  })

  it('never falls through to another provider when an explicit provider is unavailable', () => {
    const result = chooseCalendarDestinations(rows, { providers: ['google'] })
    expect(result.calendars.map((calendar) => calendar.provider)).toEqual(['google'])

    const withoutGoogle = chooseCalendarDestinations(
      rows.filter((row) => row.id === 'outlook-default'),
      { providers: ['google'] },
    )
    expect(withoutGoogle.mode).toBe('explicit_providers')
    expect(withoutGoogle.calendars).toEqual([])
    expect(withoutGoogle.unsatisfiedDestinationCount).toBe(1)
    expect(withoutGoogle.warnings).toEqual(['No writable google calendar is connected.'])
  })
})

describe('Google MCP calendar creates', () => {
  const input = {
    userId: 'owner', commandId: 'cmd', timezone: 'UTC', addMeet: true,
    event: {
      id: 'event', title: 'Meet Friday', description: null, status: 'confirmed',
      start_time: '2026-12-11T15:00:00Z', end_time: '2026-12-11T16:00:00Z',
    },
    calendars: chooseCalendarDestinations(rows, { providers: ['google'] }).calendars,
  }

  function database() {
    const receipt = vi.fn()
    const db = { from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: null }),
        upsert: (values: unknown) => {
          if (table === 'event_provider_operations') receipt(values)
          return chain
        },
        update: (values: unknown) => {
          if (table === 'event_provider_operations') receipt(values)
          return chain
        },
        single: async () => ({ data: { id: table }, error: null }),
      }
      return chain
    } }
    return { db: db as never, receipt }
  }

  it('records the provider ID before a failed Meet lookup and completes the replica', async () => {
    const { db, receipt } = database()
    const createEvent = vi.fn(async () => ({
      googleEventId: 'google-event', htmlLink: 'https://calendar.google.com/',
      conferencing: { type: 'meet', status: 'pending' },
    }))
    const pollConferencing = vi.fn(async () => {
      expect(receipt).toHaveBeenLastCalledWith(expect.objectContaining({
        payload: expect.objectContaining({ external_event_id: 'google-event' }),
      }))
      throw new Error('Google lookup unavailable')
    })
    resolveGoogleAgentAccess.mockResolvedValue({ via: 'mcp', calendar: { createEvent, pollConferencing } })

    await expect(runAsAgent('ask_scholarcal', () => createProviderReplicas(db, input))).resolves.toEqual([
      expect.objectContaining({ state: 'synced', external_event_id: 'google-event', conferencing: { type: 'meet', status: 'pending' } }),
    ])
    expect(createEvent).toHaveBeenCalledTimes(1)
    expect(pollConferencing).toHaveBeenCalledTimes(1)
    expect(receipt).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'succeeded' }))
  })

  it('records missing agent consent as a terminal failure', async () => {
    const { db, receipt } = database()
    resolveGoogleAgentAccess.mockRejectedValue(new GoogleAgentConsentRequiredError())

    await expect(runAsAgent('ask_scholarcal', () => createProviderReplicas(db, input))).resolves.toEqual([
      expect.objectContaining({ state: 'failed', error: expect.stringContaining('new Google permission') }),
    ])
    expect(receipt).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'failed' }))
  })
})
