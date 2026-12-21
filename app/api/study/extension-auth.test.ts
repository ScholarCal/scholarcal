import { beforeEach, describe, expect, it, vi } from 'vitest'

const authenticateRequestMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: authenticateRequestMock }))

import { GET as getCourses } from './courses/route'
import { POST as logSession } from './sessions/route'
import { GET as getReport } from './report/route'

describe('study tracker extension authentication', () => {
  beforeEach(() => vi.clearAllMocks())

  it('loads courses through the bearer-authenticated Supabase client', async () => {
    const rows = [{ id: 'course-1', name: 'Biology', archived: false }]
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(async () => ({ data: rows, error: null })),
    }
    const supabase = { from: vi.fn(() => chain) }
    authenticateRequestMock.mockResolvedValue({ supabase, user: { id: 'user-1' }, authMode: 'bearer' })
    const request = new Request('http://localhost/api/study/courses', {
      headers: { Authorization: 'Bearer extension-token' },
    })

    const response = await getCourses(request)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ courses: rows })
    expect(authenticateRequestMock).toHaveBeenCalledWith(request)
    expect(supabase.from).toHaveBeenCalledWith('study_courses')
  })

  it('logs a study session through the same bearer-authenticated client', async () => {
    const courseChain: any = {
      select: vi.fn(() => courseChain),
      eq: vi.fn(() => courseChain),
      single: vi.fn(async () => ({ data: { id: '123e4567-e89b-42d3-a456-426614174000' }, error: null })),
    }
    const session = { id: 'session-1', duration_minutes: 45 }
    const sessionChain: any = {
      insert: vi.fn(() => sessionChain),
      select: vi.fn(() => sessionChain),
      single: vi.fn(async () => ({ data: session, error: null })),
    }
    const supabase = {
      from: vi.fn((table: string) => table === 'study_courses' ? courseChain : sessionChain),
    }
    authenticateRequestMock.mockResolvedValue({ supabase, user: { id: 'user-1' }, authMode: 'bearer' })
    const request = new Request('http://localhost/api/study/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer extension-token' },
      body: JSON.stringify({
        course_id: '123e4567-e89b-42d3-a456-426614174000',
        duration_minutes: 45,
        source: 'timer',
      }),
    })

    const response = await logSession(request)
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ session })
    expect(sessionChain.insert).toHaveBeenCalledWith(expect.objectContaining({
      user_id: 'user-1',
      duration_minutes: 45,
      source: 'timer',
    }))
  })

  it('requires authenticateRequest for the report endpoint', async () => {
    authenticateRequestMock.mockResolvedValue(null)
    const request = new Request('http://localhost/api/study/report?window=30d', {
      headers: { Authorization: 'Bearer invalid' },
    })
    const response = await getReport(request)
    expect(response.status).toBe(401)
    expect(authenticateRequestMock).toHaveBeenCalledWith(request)
  })
})
