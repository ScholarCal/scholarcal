import { describe, it, expect } from 'vitest'
import { z } from 'zod'

const createSchema = z.object({
  name: z.string().min(1).max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).optional(),
  description: z.string().max(500).optional(),
})

const inviteSchema = z.object({
  email: z.string().email(),
  role: z.enum(['editor', 'viewer']).default('viewer'),
})

describe('shared calendar create schema', () => {
  it('accepts valid input', () => {
    expect(createSchema.safeParse({ name: 'Team Cal' }).success).toBe(true)
  })

  it('accepts with color', () => {
    expect(createSchema.safeParse({ name: 'Team Cal', color: '#ff0000' }).success).toBe(true)
  })

  it('rejects empty name', () => {
    expect(createSchema.safeParse({ name: '' }).success).toBe(false)
  })

  it('rejects name over 100 chars', () => {
    expect(createSchema.safeParse({ name: 'x'.repeat(101) }).success).toBe(false)
  })

  it('rejects invalid color', () => {
    expect(createSchema.safeParse({ name: 'Cal', color: 'red' }).success).toBe(false)
  })
})

describe('invite schema', () => {
  it('accepts valid email', () => {
    expect(inviteSchema.safeParse({ email: 'test@example.com' }).success).toBe(true)
  })

  it('defaults role to viewer', () => {
    const result = inviteSchema.safeParse({ email: 'a@b.com' })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.role).toBe('viewer')
  })

  it('accepts editor role', () => {
    expect(inviteSchema.safeParse({ email: 'a@b.com', role: 'editor' }).success).toBe(true)
  })

  it('rejects invalid email', () => {
    expect(inviteSchema.safeParse({ email: 'not-email' }).success).toBe(false)
  })

  it('rejects owner role', () => {
    expect(inviteSchema.safeParse({ email: 'a@b.com', role: 'owner' }).success).toBe(false)
  })
})
