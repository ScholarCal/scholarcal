import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockHold = vi.fn()
const mockSendGmail = vi.fn()

vi.mock('@/lib/mail/AgentMailSignature', () => ({
  AgentMailSignature: { forUser: async () => ({ sign: (body: string) => `${body}\n\n-- sent by ScholarCal` }) },
}))
vi.mock('@/lib/mail/heldEmails', () => ({
  heldEmailDesk: () => ({ hold: mockHold }),
  HELD_EMAIL_NOTICE: 'Waiting for you to press Send in ScholarCal.',
}))
vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: async () => ({ accessToken: 'tok' }),
  ensureFreshToken: async (_db: unknown, connection: unknown) => connection,
  sendGmail: (...args: unknown[]) => mockSendGmail(...args),
}))
vi.mock('@/lib/integrations/scopeCheck', () => ({ hasGmailScope: () => true }))
vi.mock('@/lib/contacts/autoPopulate', () => ({ upsertContactFromEmail: async () => {}, upsertContactFromEvent: async () => {} }))

import { executeSendEmail } from './executors'

function supabaseMock() {
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    maybeSingle: async () => ({ data: { scopes: ['https://www.googleapis.com/auth/gmail.send'] }, error: null }),
    insert: async () => ({ error: null }),
  }
  return { from: vi.fn(() => builder) } as any
}

beforeEach(() => {
  vi.clearAllMocks()
  mockSendGmail.mockResolvedValue({ messageId: 'gm-1' })
})

describe('executeSendEmail and held mail (SEC-013)', () => {
  it('holds an email an AI step wrote and does not send it', async () => {
    mockHold.mockResolvedValue({ id: 'held-1', provider: 'google' })
    const result = await executeSendEmail(supabaseMock(), 'user-1', {
      to: ['sam@school.edu'], cc: ['ta@school.edu', 'not an address'], subject: 'Meet Friday?', body: 'Hi Sam',
    }, new Map())

    expect(result).toEqual({
      status: 'completed',
      result: { held: true, held_email_id: 'held-1', provider: 'google', to: ['sam@school.edu'], message: 'Waiting for you to press Send in ScholarCal.' },
    })
    expect(mockSendGmail).not.toHaveBeenCalled()
    // The unsigned body is held; the signature is added on the owner's Send.
    expect(mockHold).toHaveBeenCalledWith('user-1', 'workflow_auto_step', expect.objectContaining({
      provider: 'google', to: ['sam@school.edu'], cc: ['ta@school.edu'], bcc: [], subject: 'Meet Friday?', body: 'Hi Sam',
    }))
  })

  it('fails the step without sending when the held draft cannot be stored', async () => {
    mockHold.mockRejectedValue(new Error('Draft queue unavailable'))
    const result = await executeSendEmail(supabaseMock(), 'user-1', { to: ['sam@school.edu'], subject: 'Meet Friday?', body: 'Hi Sam' }, new Map())
    expect(result).toEqual({ status: 'failed', error: 'Draft queue unavailable' })
    expect(mockSendGmail).not.toHaveBeenCalled()
  })
})
