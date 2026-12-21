import { beforeEach, describe, expect, it, vi } from 'vitest'

// SEC-009 (Devin review): inbox automations from non-allowlisted users get a
// clear 403 limited-beta answer instead of a failed run / HTTP 500.
const { userRef, fromMock, confirmMock, executeMock, verifyMock } = vi.hoisted(() => ({
  userRef: { current: { id: 'regular-user', email: 'student@example.com' } as { id: string; email?: string } },
  fromMock: vi.fn(),
  confirmMock: vi.fn(),
  executeMock: vi.fn(),
  verifyMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from: fromMock }) }))
vi.mock('@/lib/automations/api', () => ({
  requireUser: async () => ({ user: userRef.current, response: null }),
  insertAudit: vi.fn(),
}))
vi.mock('@/lib/automations/confirm', () => ({ confirmAutomationRunStep: confirmMock }))
vi.mock('@/lib/automations/n8n', () => ({
  n8nConfigured: () => false,
  triggerN8nAutomationRun: vi.fn(),
  verifyExecutionSignature: verifyMock,
}))
vi.mock('@/lib/automations/contractExecutor', () => ({ executeAllowedContract: executeMock }))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: fromMock }) }))

import { POST as runAutomation } from './[id]/run/route'
import { POST as confirmStep } from './confirmations/[stepId]/route'
import { POST as executeContract } from '../agent/execute/[contract]/route'
import { InboxBetaError } from '@/lib/integrations/inboxAccess'

const BETA_BODY = { error: 'Inbox features are in limited beta', code: 'INBOX_LIMITED_BETA' }

function chainReturning(result: unknown) {
  const chain: any = {}
  for (const m of ['select', 'eq', 'in', 'limit', 'update', 'insert', 'order']) chain[m] = vi.fn(() => chain)
  chain.single = vi.fn(async () => result)
  chain.maybeSingle = vi.fn(async () => result)
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
  return chain
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
  userRef.current = { id: 'regular-user', email: 'student@example.com' }
})

describe('automation execution paths (SEC-009)', () => {
  it('TC-INBOXBETA-22: running a saved inbox automation returns 403 before a run is created', async () => {
    const automation = {
      id: 'auto-1', state: 'active',
      workflow_spec: { steps: [{ contract: 'gmail.clean', risk: 'LOW', confirm: false, payload: {} }] },
    }
    const chain = chainReturning({ data: automation, error: null })
    fromMock.mockReturnValue(chain)

    const res = await runAutomation(
      new Request('https://scholarcal.test/api/automations/auto-1/run', { method: 'POST', body: '{}' }),
      { params: Promise.resolve({ id: 'auto-1' }) },
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(BETA_BODY)
    expect(fromMock).not.toHaveBeenCalledWith('automation_runs')
  })

  it('TC-INBOXBETA-23: approving an inbox step returns 403 without dispatching', async () => {
    fromMock.mockReturnValue(chainReturning({ data: { id: 'step-1', run_id: 'run-1', contract_type: 'gmail.clean' }, error: null }))
    const res = await confirmStep(
      new Request('https://scholarcal.test/api/automations/confirmations/step-1', { method: 'POST', body: JSON.stringify({ action: 'approve' }) }),
      { params: Promise.resolve({ stepId: 'step-1' }) },
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(BETA_BODY)
    expect(confirmMock).not.toHaveBeenCalled()
  })

  it('rejecting an inbox step is still allowed', async () => {
    fromMock.mockReturnValue(chainReturning({ data: { id: 'step-1', run_id: 'run-1', contract_type: 'gmail.clean' }, error: null }))
    confirmMock.mockResolvedValue({ ok: true, data: { status: 'rejected' } })
    const res = await confirmStep(
      new Request('https://scholarcal.test/api/automations/confirmations/step-1', { method: 'POST', body: JSON.stringify({ action: 'reject' }) }),
      { params: Promise.resolve({ stepId: 'step-1' }) },
    )
    expect(res.status).toBe(200)
  })

  it('TC-INBOXBETA-24: the signed single-contract endpoint maps InboxBetaError to 403', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service')
    verifyMock.mockReturnValue(true)
    fromMock.mockReturnValue(chainReturning({ data: { id: 'step-1', status: 'pending', requires_confirmation: false, depends_on_step_ids: [] }, error: null }))
    executeMock.mockRejectedValue(new InboxBetaError())

    const body = {
      run_id: '11111111-1111-4111-8111-111111111111',
      step_id: '22222222-2222-4222-8222-222222222222',
      user_id: '33333333-3333-4333-8333-333333333333',
      contract: 'gmail.clean',
      risk: 'LOW',
      payload: {},
      idempotency_key: 'idem-key-123',
    }
    const res = await executeContract(
      new Request('https://scholarcal.test/api/agent/execute/gmail.clean', { method: 'POST', body: JSON.stringify(body) }),
      { params: Promise.resolve({ contract: 'gmail.clean' }) },
    )
    const json = await res.json()
    expect(json).toEqual(BETA_BODY)
    expect(res.status).toBe(403)
  })
})
