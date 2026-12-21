import { describe, expect, it } from 'vitest'
import { buildMeetingsQuery, shouldShowMoreMeetings } from './meetingPagination'

describe('meetingPagination', () => {
  it('builds limit/page query params and optional status filter', () => {
    expect(buildMeetingsQuery({ limit: 20, page: 2 })).toBe('limit=20&page=2')
    expect(buildMeetingsQuery({ limit: 20, page: 1, hideFailed: true })).toBe('limit=20&page=1&status=recording%2Cprocessing%2Ccompleted')
  })

  it('shows more while loaded count is below total count', () => {
    expect(shouldShowMoreMeetings(20, 42)).toBe(true)
    expect(shouldShowMoreMeetings(42, 42)).toBe(false)
  })
})
