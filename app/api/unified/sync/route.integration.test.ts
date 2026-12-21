import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './route'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

vi.mock('@/lib/integrations/syncWorker', () => ({
  runCanvasSync: vi.fn(),
}))

vi.mock('@/lib/integrations/googleSyncWorker', () => ({
  runGoogleSync: vi.fn(),
}))

vi.mock('@/lib/integrations/microsoftSyncWorker', () => ({
  runMicrosoftSync: vi.fn(),
}))

vi.mock('@/lib/integrations/caldavSyncWorker', () => ({
  runCalDavSync: vi.fn(),
}))

vi.mock('@/lib/integrations/icalSubscriptions', () => ({
  syncAllSubscriptions: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { runCanvasSync } from '@/lib/integrations/syncWorker'
import { runGoogleSync } from '@/lib/integrations/googleSyncWorker'
import { runMicrosoftSync } from '@/lib/integrations/microsoftSyncWorker'
import { runCalDavSync } from '@/lib/integrations/caldavSyncWorker'
import { syncAllSubscriptions } from '@/lib/integrations/icalSubscriptions'

const mockedCreateClient = vi.mocked(createClient)
const mockedRunCanvasSync = vi.mocked(runCanvasSync)
const mockedRunGoogleSync = vi.mocked(runGoogleSync)
const mockedRunMicrosoftSync = vi.mocked(runMicrosoftSync)
const mockedRunCalDavSync = vi.mocked(runCalDavSync)
const mockedSyncAllSubscriptions = vi.mocked(syncAllSubscriptions)

const USER_ID = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'

function makeRequest(provider: 'canvas' | 'google' | 'microsoft' | 'caldav' | 'all') {
  return makeRawRequest({ provider })
}

function makeRawRequest(body: unknown) {
  return new Request('http://localhost/api/unified/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function makeSupabase() {
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data: { id: 'conn-1' }, error: null })),
    upsert: vi.fn(async () => ({ error: null })),
  }

  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: USER_ID, email: 'user@example.com' } }, error: null })),
    },
    from: vi.fn(() => chain),
  } as any
}

function canvasResultPartialWithDiagnostics() {
  return {
    connectionId: 'conn-1',
    status: 'partial' as const,
    eventsInserted: 3,
    eventsUpdated: 0,
    eventsUnchanged: 0,
    eventsStaled: 0,
    proposedCreated: 1,
    error: 'Partial sync: restricted Canvas course access (403)',
    diagnostics: {
      canvas: {
        calendar_events: { forbidden_course_ids: [101, 202] },
        assignments: { forbidden_course_ids: [202, 303] },
      },
    },
    windowStart: new Date().toISOString(),
    windowEnd: new Date().toISOString(),
    durationMs: 10,
  }
}

describe('POST /api/unified/sync diagnostics', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedCreateClient.mockResolvedValue(makeSupabase())
    mockedRunGoogleSync.mockResolvedValue({
      connectionId: 'g-1',
      status: 'success',
      eventsInserted: 0,
      eventsUpdated: 0,
      eventsUnchanged: 0,
      eventsStaled: 0,
      proposedCreated: 0,
      error: null,
      windowStart: new Date().toISOString(),
      windowEnd: new Date().toISOString(),
      durationMs: 1,
    } as any)
    mockedRunMicrosoftSync.mockResolvedValue({
      connectionId: 'm-1',
      status: 'success',
      eventsInserted: 0,
      eventsUpdated: 0,
      eventsUnchanged: 0,
      eventsStaled: 0,
      proposedCreated: 0,
      error: null,
      windowStart: new Date().toISOString(),
      windowEnd: new Date().toISOString(),
      durationMs: 1,
    } as any)
    mockedRunCalDavSync.mockResolvedValue({
      connectionId: 'd-1',
      status: 'success',
      eventsInserted: 0,
      eventsUpdated: 0,
      eventsUnchanged: 0,
      eventsStaled: 0,
      proposedCreated: 0,
      error: null,
      windowStart: new Date().toISOString(),
      windowEnd: new Date().toISOString(),
      durationMs: 1,
    } as any)
    mockedSyncAllSubscriptions.mockResolvedValue({
      synced: 0,
      imported: 0,
      updated: 0,
      stale: 0,
      errors: [],
    })
  })

  it('SCUX-06: provider=canvas returns structured diagnostics with forbidden course ids', async () => {
    mockedRunCanvasSync.mockResolvedValue(canvasResultPartialWithDiagnostics() as any)

    const res = await POST(makeRequest('canvas'))
    expect(res.status).toBe(207)
    const body = await res.json()

    expect(body.status).toBe('partial')
    expect(body.diagnostics?.canvas?.calendar_events?.forbidden_course_ids).toEqual([101, 202])
    expect(body.diagnostics?.canvas?.assignments?.forbidden_course_ids).toEqual([202, 303])
    // backward-compat
    expect(typeof body.error).toBe('string')
  })

  it('SCUX-06b: provider=all keeps provider envelopes and diagnostics for canvas branch', async () => {
    mockedRunCanvasSync.mockResolvedValue(canvasResultPartialWithDiagnostics() as any)

    const res = await POST(makeRequest('all'))
    expect(res.status).toBe(207)
    const body = await res.json()

    expect(body.canvas?.status).toBe('partial')
    expect(body.canvas?.diagnostics?.canvas?.assignments?.forbidden_course_ids).toEqual([202, 303])
    expect(body.google?.status).toBe('success')
    expect(body.microsoft?.status).toBe('success')
  })

  it('SCUX-06c: provider=microsoft dispatches microsoft sync worker', async () => {
    mockedRunMicrosoftSync.mockResolvedValue({
      connectionId: 'm-1',
      status: 'success',
      eventsInserted: 2,
      eventsUpdated: 1,
      eventsUnchanged: 0,
      eventsStaled: 0,
      proposedCreated: 0,
      error: null,
      windowStart: new Date().toISOString(),
      windowEnd: new Date().toISOString(),
      durationMs: 5,
    } as any)

    const res = await POST(makeRequest('microsoft'))
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.connectionId).toBe('m-1')
    expect(body.status).toBe('success')
    expect(mockedRunMicrosoftSync).toHaveBeenCalledOnce()
  })

  it('SCUX-07: provider=google surfaces worker exceptions as unified route failure detail', async () => {
    mockedRunGoogleSync.mockRejectedValueOnce(new Error('google upstream timeout'))

    const res = await POST(makeRequest('google'))
    expect(res.status).toBe(500)

    const body = await res.json()
    expect(body.error).toBe('Unified sync route failed')
    expect(body.detail).toContain('google upstream timeout')
  })

  it('SCUX-07b: provider=google normalizes non-Error thrown values to fallback route detail', async () => {
    mockedRunGoogleSync.mockRejectedValueOnce('google hard-fail string')

    const res = await POST(makeRequest('google'))
    expect(res.status).toBe(500)

    const body = await res.json()
    expect(body.error).toBe('Unified sync route failed')
    expect(body.detail).toBe('Unhandled unified sync route error')
  })

  it('SCUX-08: returns 401 and does not dispatch workers when auth session lookup fails', async () => {
    const supabase = makeSupabase()
    supabase.auth.getUser = vi.fn(async () => ({
      data: { user: null },
      error: { message: 'session missing' },
    }))
    mockedCreateClient.mockResolvedValueOnce(supabase)

    const res = await POST(makeRequest('all'))
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'Unauthorized' })

    expect(mockedRunCanvasSync).not.toHaveBeenCalled()
    expect(mockedRunGoogleSync).not.toHaveBeenCalled()
    expect(mockedRunMicrosoftSync).not.toHaveBeenCalled()
  })

  it('SCUX-08b: returns 401 and does not dispatch workers when auth returns no user without an explicit error', async () => {
    const supabase = makeSupabase()
    supabase.auth.getUser = vi.fn(async () => ({
      data: { user: null },
      error: null,
    }))
    mockedCreateClient.mockResolvedValueOnce(supabase)

    const res = await POST(makeRequest('google'))
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'Unauthorized' })

    expect(mockedRunCanvasSync).not.toHaveBeenCalled()
    expect(mockedRunGoogleSync).not.toHaveBeenCalled()
    expect(mockedRunMicrosoftSync).not.toHaveBeenCalled()
    expect(mockedRunCalDavSync).not.toHaveBeenCalled()
  })

  it('SCUX-09: returns 400 and does not dispatch workers for unsupported provider values', async () => {
    const res = await POST(makeRawRequest({ provider: 'dropbox' }))

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({
      error: "provider must be one of: 'canvas', 'google', 'microsoft', 'caldav', 'all'",
    })

    expect(mockedRunCanvasSync).not.toHaveBeenCalled()
    expect(mockedRunGoogleSync).not.toHaveBeenCalled()
    expect(mockedRunMicrosoftSync).not.toHaveBeenCalled()
    expect(mockedRunCalDavSync).not.toHaveBeenCalled()
  })

  it('SCUX-10: provider=all degrades to partial and preserves per-provider error envelope when one worker throws', async () => {
    mockedRunCanvasSync.mockResolvedValue({
      connectionId: 'c-1',
      status: 'success',
      eventsInserted: 1,
      eventsUpdated: 0,
      eventsUnchanged: 0,
      eventsStaled: 0,
      proposedCreated: 0,
      error: null,
      windowStart: new Date().toISOString(),
      windowEnd: new Date().toISOString(),
      durationMs: 1,
    } as any)
    mockedRunGoogleSync.mockRejectedValueOnce(new Error('google fetch exploded'))

    const res = await POST(makeRequest('all'))

    expect(res.status).toBe(207)
    const body = await res.json()

    expect(body.canvas?.status).toBe('success')
    expect(body.google?.status).toBe('failed')
    expect(body.google?.error).toContain('google fetch exploded')
    expect(body.microsoft?.status).toBe('success')
    expect(mockedSyncAllSubscriptions).toHaveBeenCalledOnce()
  })

  it('SCUX-10b: provider=all normalizes non-Error worker throws to provider-specific fallback message', async () => {
    mockedRunCanvasSync.mockRejectedValueOnce('hard-fail-non-error')

    const res = await POST(makeRequest('all'))

    expect(res.status).toBe(207)
    const body = await res.json()

    expect(body.canvas?.status).toBe('failed')
    expect(body.canvas?.error).toBe('Canvas sync threw')
    expect(body.google?.status).toBe('success')
    expect(body.microsoft?.status).toBe('success')
  })

  it('SCUX-11: malformed JSON body falls back to provider=all and still dispatches all workers', async () => {
    mockedRunCanvasSync.mockResolvedValue({
      connectionId: 'c-1',
      status: 'success',
      eventsInserted: 1,
      eventsUpdated: 0,
      eventsUnchanged: 0,
      eventsStaled: 0,
      proposedCreated: 0,
      error: null,
      windowStart: new Date().toISOString(),
      windowEnd: new Date().toISOString(),
      durationMs: 1,
    } as any)

    const malformedJsonRequest = new Request('http://localhost/api/unified/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{',
    })

    const res = await POST(malformedJsonRequest)

    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.canvas?.status).toBe('success')
    expect(body.google?.status).toBe('success')
    expect(body.microsoft?.status).toBe('success')

    expect(mockedRunCanvasSync).toHaveBeenCalledOnce()
    expect(mockedRunGoogleSync).toHaveBeenCalledOnce()
    expect(mockedRunMicrosoftSync).toHaveBeenCalledOnce()
  })
})
