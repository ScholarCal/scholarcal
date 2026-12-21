// Contract tests: inbound Twilio SMS webhook (STOP/START/HELP consent mirroring)
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computeTwilioSignature } from '@/lib/notifications/twilioSignature'

const mockUpdate = vi.fn()
const mockIn = vi.fn(() => Promise.resolve({ data: null, error: null }))
const mockEq = vi.fn()
const mockSelect = vi.fn(() => ({ eq: mockEq }))
const mockFrom = vi.fn(() => ({ select: mockSelect, update: mockUpdate }))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: mockFrom }),
}))

import { POST } from './route'

const TOKEN = '12345678901234567890123456789012'
const URL = 'https://scholarcal.com/api/webhooks/twilio/sms'

/** A settings row matching the sender, as the route's lookup would return it. */
function userFound() {
  mockEq.mockReturnValue(Promise.resolve({ data: [{ user_id: 'user-1' }], error: null }))
}

function userNotFound() {
  mockEq.mockReturnValue(Promise.resolve({ data: [], error: null }))
}

/** Build a request signed the way Twilio signs it. */
function signedRequest(params: Record<string, string>, opts: { signature?: string } = {}) {
  const body = new URLSearchParams(params).toString()
  // Re-parse so the signed map matches exactly what the route reconstructs.
  const parsed = Object.fromEntries(new URLSearchParams(body))
  const signature = opts.signature ?? computeTwilioSignature(TOKEN, URL, parsed)
  return new Request(URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-twilio-signature': signature,
    },
    body,
  })
}

/** The single field the route writes; undefined when it wrote nothing. */
function patchWritten() {
  return mockUpdate.mock.calls[0]?.[0]
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUpdate.mockReturnValue({ in: mockIn })
  process.env.TWILIO_AUTH_TOKEN = TOKEN
  process.env.TWILIO_SMS_WEBHOOK_URL = URL
})

describe('POST /api/webhooks/twilio/sms — authentication', () => {
  it('TC-SMSHOOK-01: rejects an unsigned request with 403 and writes nothing', async () => {
    // Proves the route exists and refuses forged requests: knowing the URL must
    // not be enough to silence someone else's reminders.
    const res = await POST(new Request(URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'From=%2B16507194643&Body=STOP',
    }))

    expect(res.status).toBe(403)
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('TC-SMSHOOK-02: rejects a signature computed over different parameters', async () => {
    const forged = computeTwilioSignature(TOKEN, URL, { From: '+15551234567', Body: 'STOP' })
    const res = await POST(signedRequest(
      { From: '+16507194643', Body: 'STOP' },
      { signature: forged },
    ))

    expect(res.status).toBe(403)
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('TC-SMSHOOK-03: fails closed when no auth token is configured', async () => {
    delete process.env.TWILIO_AUTH_TOKEN
    const res = await POST(signedRequest({ From: '+16507194643', Body: 'STOP' }))

    expect(res.status).toBe(403)
    expect(mockUpdate).not.toHaveBeenCalled()
  })
})

describe('POST /api/webhooks/twilio/sms — consent mirroring', () => {
  it('TC-SMSHOOK-04: STOP records the opt-out and disables notify_sms', async () => {
    userFound()
    const res = await POST(signedRequest({
      From: '+16507194643', Body: 'STOP', OptOutType: 'STOP',
    }))

    expect(res.status).toBe(200)
    const patch = patchWritten()
    expect(patch.notify_sms).toBe(false)
    expect(typeof patch.sms_opt_out_at).toBe('string')
    expect(mockIn).toHaveBeenCalledWith('user_id', ['user-1'])
  })

  it('TC-SMSHOOK-05: START clears the opt-out without re-enabling notify_sms', async () => {
    // The user asked to stop being blocked, not to resume every reminder they
    // had previously configured — that toggle stays theirs to set.
    userFound()
    await POST(signedRequest({ From: '+16507194643', Body: 'START', OptOutType: 'START' }))

    const patch = patchWritten()
    expect(patch.sms_opt_out_at).toBeNull()
    expect(typeof patch.sms_opt_in_at).toBe('string')
    expect(patch).not.toHaveProperty('notify_sms')
  })

  it('TC-SMSHOOK-06: HELP changes nothing in the database', async () => {
    userFound()
    const res = await POST(signedRequest({ From: '+16507194643', Body: 'HELP', OptOutType: 'HELP' }))

    expect(res.status).toBe(200)
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('TC-SMSHOOK-07: prefers OptOutType over a Body that disagrees', async () => {
    // Twilio has already acted on its own classification; ours must not diverge.
    userFound()
    await POST(signedRequest({
      From: '+16507194643', Body: 'please stop by later', OptOutType: 'STOP',
    }))

    expect(patchWritten().notify_sms).toBe(false)
  })

  it('TC-SMSHOOK-08: falls back to Body when Twilio sends no OptOutType', async () => {
    userFound()
    await POST(signedRequest({ From: '+16507194643', Body: 'STOP' }))

    expect(patchWritten().notify_sms).toBe(false)
  })

  it('TC-SMSHOOK-09: an ordinary reply is acknowledged without mutation', async () => {
    userFound()
    const res = await POST(signedRequest({ From: '+16507194643', Body: 'stop by at 5?' }))

    expect(res.status).toBe(200)
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('TC-SMSHOOK-10: an unknown phone number succeeds without mutation', async () => {
    // A retry cannot fix "no user has that number"; it is settled, not transient.
    userNotFound()
    const res = await POST(signedRequest({ From: '+15550009999', Body: 'STOP', OptOutType: 'STOP' }))

    expect(res.status).toBe(200)
    expect(mockUpdate).not.toHaveBeenCalled()
  })
})

describe('POST /api/webhooks/twilio/sms — response body', () => {
  it('TC-SMSHOOK-11: returns empty TwiML so Twilio sends no second reply', async () => {
    // Advanced Opt-Out already sent the STOP confirmation; a body here would
    // double-message the user.
    userFound()
    const res = await POST(signedRequest({ From: '+16507194643', Body: 'STOP', OptOutType: 'STOP' }))
    const text = await res.text()

    expect(res.headers.get('content-type')).toContain('text/xml')
    expect(text).toBe('<?xml version="1.0" encoding="UTF-8"?><Response></Response>')
    expect(text).not.toMatch(/<Message>/i)
  })
})
