import { describe, it, expect, vi, beforeEach } from 'vitest'

// Unit tests for the comments route validation logic

import { z } from 'zod'

const commentSchema = z.object({
  content: z.string().min(1).max(5000),
})

describe('comment schema validation', () => {
  it('accepts valid content', () => {
    const result = commentSchema.safeParse({ content: 'This is a note' })
    expect(result.success).toBe(true)
  })

  it('rejects empty content', () => {
    const result = commentSchema.safeParse({ content: '' })
    expect(result.success).toBe(false)
  })

  it('rejects missing content', () => {
    const result = commentSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it('rejects content over 5000 chars', () => {
    const result = commentSchema.safeParse({ content: 'x'.repeat(5001) })
    expect(result.success).toBe(false)
  })

  it('accepts content at exactly 5000 chars', () => {
    const result = commentSchema.safeParse({ content: 'x'.repeat(5000) })
    expect(result.success).toBe(true)
  })

  it('accepts content with newlines', () => {
    const result = commentSchema.safeParse({ content: 'Line 1\nLine 2\nLine 3' })
    expect(result.success).toBe(true)
  })
})
