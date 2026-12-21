import { describe, expect, it } from 'vitest'
import { parseMeetingsQuery } from './pagination'

describe('parseMeetingsQuery', () => {
  it('defaults to first page of 20 rows', () => {
    expect(parseMeetingsQuery(new URL('http://localhost/api/meetings').searchParams)).toEqual({
      limit: 20,
      page: 1,
      offset: 0,
      to: 19,
      statuses: null,
    })
  })

  it('clamps limit and page values', () => {
    expect(parseMeetingsQuery(new URL('http://localhost/api/meetings?limit=500&page=0').searchParams)).toMatchObject({
      limit: 100,
      page: 1,
      offset: 0,
      to: 99,
    })
  })

  it('parses comma-separated status filters', () => {
    expect(parseMeetingsQuery(new URL('http://localhost/api/meetings?status=recording,completed').searchParams).statuses).toEqual([
      'recording',
      'completed',
    ])
  })
})
