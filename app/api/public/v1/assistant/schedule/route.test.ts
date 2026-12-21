import { beforeEach, describe, expect, it, vi } from 'vitest'

const schedule = vi.hoisted(() => vi.fn())

vi.mock('@/app/api/assistant/schedule/route', () => ({ POST: schedule }))

import { POST } from './route'

const IDEMPOTENCY_KEY = '018f4ad4-5f84-7a7b-8c9d-0123456789ab'

function request(body: unknown, authorization = 'Bearer sc-test') {
  return new Request('https://scholarcal.com/api/public/v1/assistant/schedule', {
    method: 'POST',
    headers: { Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  schedule.mockResolvedValue(Response.json({ stage: 'batch_proposal', status: 'planning' }))
})

describe('POST /api/public/v1/assistant/schedule', () => {
  it('requires a UUID idempotency key and non-empty message', async () => {
    const response = await POST(request({ message: '', idempotency_key: 'not-a-uuid' }))
    expect(response.status).toBe(400)
    expect(schedule).not.toHaveBeenCalled()
  })

  it('requires a ScholarCal API key', async () => {
    const response = await POST(request({
      message: 'Plan my homework',
      idempotency_key: IDEMPOTENCY_KEY,
    }, 'Bearer supabase-token'))
    expect(response.status).toBe(401)
    expect(schedule).not.toHaveBeenCalled()
  })

  it('forwards the stable payload to the canonical scheduler', async () => {
    const response = await POST(request({
      message: 'Plan my homework',
      idempotency_key: IDEMPOTENCY_KEY,
    }))

    expect(response.status).toBe(200)
    expect(schedule).toHaveBeenCalledOnce()
    const forwarded = vi.mocked(schedule).mock.calls[0]?.[0] as Request
    expect(forwarded.url).toBe('https://scholarcal.com/api/assistant/schedule')
    expect(forwarded.headers.get('authorization')).toBe('Bearer sc-test')
    expect(await forwarded.json()).toEqual({
      message: 'Plan my homework',
      command_id: IDEMPOTENCY_KEY,
      history: [],
    })
  })

  it('TC-PRC-API-01: a weekly AI scheduling denial becomes 402 QUOTA_EXCEEDED with remaining, reset time and an absolute upgrade link', async () => {
    schedule.mockResolvedValue(Response.json({
      error: 'Weekly usage limit reached',
      code: 'USAGE_LIMIT_REACHED',
      feature: 'ai_scheduling',
      tier: 'free',
      limit: 10,
      used: 10,
      requested: 1,
      remaining: 0,
      reset_at: '2026-11-23T00:00:00.000Z',
      upgrade_url: '/pricing?checkout=pro_monthly',
      recommended_plan: 'pro',
    }, { status: 429 }))
    const response = await POST(request({ message: 'Plan my homework', idempotency_key: IDEMPOTENCY_KEY }))
    const body = await response.json()
    expect(response.status).toBe(402)
    expect(body).toMatchObject({
      code: 'QUOTA_EXCEEDED',
      feature: 'ai_scheduling',
      period: 'week',
      tier: 'free',
      tier_name: 'Free',
      limit: 10,
      used: 10,
      remaining: 0,
      reset_at: '2026-11-23T00:00:00.000Z',
      recommended_plan: 'pro',
      recommended_plan_name: 'Plus',
      upgrade_url: 'https://scholarcal.com/pricing?checkout=pro_monthly&source=api',
    })
  })

  it('TC-PRC-API-01b: other 429s (rate limits) pass through untouched', async () => {
    schedule.mockResolvedValue(Response.json({ error: 'Slow down', code: 'RATE_LIMITED' }, { status: 429 }))
    const response = await POST(request({ message: 'Plan my homework', idempotency_key: IDEMPOTENCY_KEY }))
    expect(response.status).toBe(429)
    expect((await response.json()).code).toBe('RATE_LIMITED')
  })
})
