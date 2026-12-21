import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createSupabaseClient = vi.hoisted(() => vi.fn())
vi.mock('@supabase/supabase-js', () => ({ createClient: createSupabaseClient }))

import { GET } from './route'

describe('Personal iCal feed isolation', () => {
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key'
    vi.clearAllMocks()
  })

  afterEach(() => {
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl
    if (previousKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previousKey
  })

  it('exports only Personal rows and excludes shared-calendar events', async () => {
    const settingsChain: any = {}
    settingsChain.select = vi.fn(() => settingsChain)
    settingsChain.eq = vi.fn(() => settingsChain)
    settingsChain.single = vi.fn(async () => ({ data: { user_id: 'user-1' }, error: null }))

    const eventsChain: any = {}
    eventsChain.select = vi.fn(() => eventsChain)
    eventsChain.eq = vi.fn(() => eventsChain)
    eventsChain.is = vi.fn(() => eventsChain)
    eventsChain.neq = vi.fn(() => eventsChain)
    eventsChain.gte = vi.fn(() => eventsChain)
    eventsChain.lte = vi.fn(() => eventsChain)
    eventsChain.order = vi.fn(async () => ({ data: [], error: null }))

    createSupabaseClient.mockReturnValue({
      from: vi.fn((table: string) => table === 'user_settings' ? settingsChain : eventsChain),
    })

    const response = await GET(new Request('https://scholarcal.com/api/calendar/ical?token=feed-token'))

    expect(response.status).toBe(200)
    expect(eventsChain.eq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(eventsChain.is).toHaveBeenCalledWith('shared_calendar_id', null)
    expect(await response.text()).toContain('BEGIN:VCALENDAR')
  })
})
