import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockClaimJobs,
  mockCompleteJob,
  mockFailJob,
  mockRunWorkflow,
  mockConfirmStep,
  mockSkipStep,
  mockUpdateEqSecond,
  mockUpdateEqFirst,
  mockUpdateNeq,
  mockFrom,
} = vi.hoisted(() => {
  const updateNeq = vi.fn(() => Promise.resolve({ error: null }))
  const updateEqSecond = vi.fn(() => Object.assign(Promise.resolve({ error: null }), { neq: updateNeq }))
  const updateEqFirst = vi.fn(() => ({ eq: updateEqSecond }))
  return {
    mockClaimJobs: vi.fn(),
    mockCompleteJob: vi.fn(),
    mockFailJob: vi.fn(),
    mockRunWorkflow: vi.fn(),
    mockConfirmStep: vi.fn(),
    mockSkipStep: vi.fn(),
    mockUpdateEqSecond: updateEqSecond,
    mockUpdateNeq: updateNeq,
    mockUpdateEqFirst: updateEqFirst,
    mockFrom: vi.fn(() => ({
      update: vi.fn(() => ({ eq: updateEqFirst })),
    })),
  }
})

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ from: mockFrom })),
}))

vi.mock('@/lib/workflows/dispatchQueue', () => ({
  claimWorkflowDispatchJobs: mockClaimJobs,
  completeWorkflowDispatchJob: mockCompleteJob,
  failWorkflowDispatchJob: mockFailJob,
}))

vi.mock('@/lib/workflows/orchestrator', () => ({
  runWorkflow: mockRunWorkflow,
  confirmStep: mockConfirmStep,
  skipStep: mockSkipStep,
}))

import { POST } from './route'

describe('POST /api/assistant/workflow/process', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
    process.env.CRON_SECRET = 'cron-secret'
  })

  it('requires worker authorization', async () => {
    const res = await POST(new Request('http://localhost/api/assistant/workflow/process', { method: 'POST', body: '{}' }))
    expect(res.status).toBe(401)
  })

  it('claims and executes queued workflow jobs', async () => {
    mockClaimJobs.mockResolvedValue([
      {
        id: 'job-1',
        workflow_id: 'wf-1',
        user_id: 'user-1',
        action: 'run',
      },
    ])
    mockRunWorkflow.mockResolvedValue({
      workflowId: 'wf-1',
      status: 'completed',
      steps: [],
      awaitingStep: null,
    })

    const res = await POST(new Request('http://localhost/api/assistant/workflow/process', {
      method: 'POST',
      headers: { Authorization: 'Bearer cron-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ limit: 3 }),
    }))

    expect(res.status).toBe(200)
    expect(mockClaimJobs).toHaveBeenCalled()
    expect(mockRunWorkflow).toHaveBeenCalledWith(expect.anything(), 'user-1', 'wf-1')
    expect(mockCompleteJob).toHaveBeenCalledWith(expect.anything(), 'job-1')
  })

  it('dead-letters exhausted jobs and marks workflow failed', async () => {
    mockClaimJobs.mockResolvedValue([
      {
        id: 'job-2',
        workflow_id: 'wf-2',
        user_id: 'user-2',
        action: 'confirm',
        step_id: 'step-2',
        attempt_count: 5,
        max_attempts: 5,
      },
    ])
    mockConfirmStep.mockRejectedValue(new Error('network timeout'))
    mockFailJob.mockResolvedValue('dead_letter')

    const res = await POST(new Request('http://localhost/api/assistant/workflow/process', {
      method: 'POST',
      headers: { Authorization: 'Bearer service-role-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }))

    expect(res.status).toBe(200)
    expect(mockFailJob).toHaveBeenCalled()
    expect(mockFrom).toHaveBeenCalledWith('workflows')
    expect(mockFrom).toHaveBeenCalledWith('workflow_steps')
    // TC-WF-CANCEL-CONFLICT-02: a dead-lettered job never overwrites a cancellation.
    expect(mockUpdateNeq).toHaveBeenCalledWith('status', 'cancelled')
  })
})
