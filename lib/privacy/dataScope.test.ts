import { describe, expect, it, vi } from 'vitest'
import { asRedactionPolicy, type DataScope, type RedactionPolicy } from './dataScope'

describe('asRedactionPolicy', () => {
  it('TC-DS-01: wraps a plain function as a RedactionPolicy', () => {
    const redactFn = vi.fn((raw: { secret: string }) => ({ safe: raw.secret.length }))
    const policy: RedactionPolicy<{ secret: string }, { safe: number }> = asRedactionPolicy(redactFn)

    expect(policy.redact({ secret: 'abcd' })).toEqual({ safe: 4 })
    expect(redactFn).toHaveBeenCalledWith({ secret: 'abcd' })
  })
})

describe('DataScope', () => {
  it('TC-DS-02: an implementation only exposes what query() returns', () => {
    class FixedScope implements DataScope<number, { doubled: number }> {
      query(input: number) {
        return { doubled: input * 2 }
      }
    }

    const scope = new FixedScope()
    expect(scope.query(21)).toEqual({ doubled: 42 })
  })
})
