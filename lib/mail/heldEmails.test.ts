import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/mail/sendUserMail', () => ({ sendUserMail: vi.fn() }))

import { runAsAgent } from '@/lib/integrations/googleMcp/origin'
import {
  HeldEmailDesk,
  HeldEmailLimitError,
  MAX_PENDING_HELD_EMAILS,
  holdIfAgentDriven,
  type HeldEmail,
  type HeldEmailDraft,
  type HeldEmailRepository,
} from './heldEmails'

const USER = { id: 'u1', email: 'owner@x.com' } as any
const DRAFT: HeldEmailDraft = { provider: 'google', to: ['a@b.com'], cc: ['c@d.com'], subject: 'Hi', body: 'There' }

/** An in-memory table with the same claim rule as the database: only a pending row can be taken. */
function memoryRepo(): HeldEmailRepository & { rows: HeldEmail[] } {
  const rows: HeldEmail[] = []
  let next = 1
  return {
    rows,
    insert: vi.fn(async (userId, source, draft) => {
      const row: HeldEmail = {
        id: `id-${next++}`, userId, source, provider: draft.provider, to: draft.to, cc: draft.cc ?? [], bcc: draft.bcc ?? [],
        subject: draft.subject, body: draft.body, context: draft.context ?? {}, status: 'pending', providerMessageId: null, error: null,
        createdAt: new Date().toISOString(), decidedAt: null, expiresAt: new Date(Date.now() + 86400_000).toISOString(),
      }
      rows.push(row)
      return row
    }),
    listPending: vi.fn(async (userId) => rows.filter((row) => row.userId === userId && row.status === 'pending')),
    claim: vi.fn(async (userId, id) => {
      const row = rows.find((item) => item.id === id && item.userId === userId && item.status === 'pending')
      if (!row) return null
      row.status = 'sending'
      return { ...row }
    }),
    settle: vi.fn(async (userId, id, patch) => {
      const row = rows.find((item) => item.id === id && item.userId === userId)
      if (row) Object.assign(row, { status: patch.status, providerMessageId: patch.providerMessageId ?? null, error: patch.error ?? null })
    }),
    discard: vi.fn(async (userId, id) => {
      const row = rows.find((item) => item.id === id && item.userId === userId && item.status === 'pending')
      if (!row) return false
      row.status = 'discarded'
      return true
    }),
  }
}

describe('HeldEmailDesk', () => {
  it('holds a draft as pending without sending it', async () => {
    const repo = memoryRepo()
    const send = vi.fn()
    const held = await new HeldEmailDesk(repo, send, () => ({})).hold('u1', 'workflow_auto_step', DRAFT)
    expect(held).toMatchObject({ status: 'pending', source: 'workflow_auto_step', to: ['a@b.com'], cc: ['c@d.com'] })
    expect(send).not.toHaveBeenCalled()
  })

  it('rejects malformed held headers before storage and when approving an older row', async () => {
    const repo = memoryRepo()
    const send = vi.fn()
    const desk = new HeldEmailDesk(repo, send, () => ({}))
    const invalid = { ...DRAFT, cc: ['c@d.com\r\n'] }
    await expect(desk.hold('u1', 'automation', invalid)).rejects.toThrow('Invalid held email')
    expect(repo.rows).toHaveLength(0)
    const oldRow = await repo.insert('u1', 'automation', invalid)
    await expect(desk.send(USER, oldRow.id)).resolves.toMatchObject({ status: 'failed', httpStatus: 422 })
    expect(send).not.toHaveBeenCalled()
  })

  it('stops holding once too many emails are waiting', async () => {
    const repo = memoryRepo()
    const desk = new HeldEmailDesk(repo, vi.fn(), () => ({}))
    for (let i = 0; i < MAX_PENDING_HELD_EMAILS; i += 1) await desk.hold('u1', 'automation', DRAFT)
    await expect(desk.hold('u1', 'automation', DRAFT)).rejects.toBeInstanceOf(HeldEmailLimitError)
  })

  it('sends exactly the held email once on the owner\'s click, even when clicked twice', async () => {
    const repo = memoryRepo()
    const send = vi.fn(async () => ({ status: 200, body: { messageId: 'gm-1' } }))
    const desk = new HeldEmailDesk(repo, send, () => ({}))
    const held = await desk.hold('u1', 'public_api_agent', DRAFT)

    const [first, second] = await Promise.all([desk.send(USER, held.id), desk.send(USER, held.id)])
    expect([first.status, second.status].sort()).toEqual(['not_pending', 'sent'])
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      user: USER,
      input: { provider: 'google', to: ['a@b.com'], cc: ['c@d.com'], bcc: [], subject: 'Hi', body: 'There' },
    }))
    expect(repo.rows[0]).toMatchObject({ status: 'sent', providerMessageId: 'gm-1' })
  })

  it('refuses fallback proposals once the last offerable time passes', async () => {
    const repo = memoryRepo()
    const send = vi.fn()
    const desk = new HeldEmailDesk(repo, send, () => ({}))
    const held = await desk.hold('u1', 'a2a_fallback', { ...DRAFT, context: { send_before: Date.now() - 1 } })
    await expect(desk.send(USER, held.id)).resolves.toMatchObject({ status: 'failed', httpStatus: 409 })
    expect(send).not.toHaveBeenCalled()
  })

  it('puts the email back when the send was refused before reaching the provider', async () => {
    const repo = memoryRepo()
    const desk = new HeldEmailDesk(repo, vi.fn(async () => ({ status: 404, body: { error: 'no_connection', message: 'No Google connection found' } })), () => ({}))
    const held = await desk.hold('u1', 'automation', DRAFT)
    await expect(desk.send(USER, held.id)).resolves.toMatchObject({ status: 'not_sent', httpStatus: 404 })
    expect(repo.rows[0]).toMatchObject({ status: 'pending', error: 'No Google connection found' })
  })

  it('marks the email failed when the provider failed, since it may have gone out', async () => {
    const repo = memoryRepo()
    const desk = new HeldEmailDesk(repo, vi.fn(async () => ({ status: 502, body: { error: 'gmail_send_failed', message: 'timeout' } })), () => ({}))
    const held = await desk.hold('u1', 'automation', DRAFT)
    await expect(desk.send(USER, held.id)).resolves.toMatchObject({ status: 'failed', httpStatus: 502 })
    expect(repo.rows[0].status).toBe('failed')
  })

  it('never sends or discards another person\'s email', async () => {
    const repo = memoryRepo()
    const send = vi.fn()
    const desk = new HeldEmailDesk(repo, send, () => ({}))
    const held = await desk.hold('someone-else', 'automation', DRAFT)
    await expect(desk.send(USER, held.id)).resolves.toEqual({ status: 'not_pending' })
    await expect(desk.discard('u1', held.id)).resolves.toBe(false)
    expect(send).not.toHaveBeenCalled()
  })
})

describe('holdIfAgentDriven', () => {
  it('lets the owner\'s own send through', async () => {
    const desk = { hold: vi.fn() }
    await expect(holdIfAgentDriven('u1', DRAFT, desk)).resolves.toBeNull()
    expect(desk.hold).not.toHaveBeenCalled()
  })

  it('holds a send an AI step makes, under that step\'s name', async () => {
    const desk = { hold: vi.fn(async () => ({ id: 'held-1' }) as HeldEmail) }
    await expect(runAsAgent('agent_negotiation', () => holdIfAgentDriven('u1', DRAFT, desk))).resolves.toEqual({ id: 'held-1' })
    expect(desk.hold).toHaveBeenCalledWith('u1', 'agent_negotiation', DRAFT)
  })
})
