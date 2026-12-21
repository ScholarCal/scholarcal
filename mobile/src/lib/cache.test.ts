import { describe, expect, it } from 'vitest'
import { scopedCacheKey } from './cache'

describe('scopedCacheKey', () => {
  it('keeps offline data isolated between accounts on a shared device', () => {
    expect(scopedCacheKey('user-a', 'events')).toBe('user-a.events')
    expect(scopedCacheKey('user-b', 'events')).not.toBe(scopedCacheKey('user-a', 'events'))
  })
})
