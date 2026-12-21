import { describe, expect, it, vi } from 'vitest'
import { resolveContact } from './resolve'

function createMock(matches: any[], error: any = null) {
  const b: any = {
    select: vi.fn(() => b),
    eq: vi.fn(() => b),
    ilike: vi.fn(() => b),
    limit: vi.fn(() => b),
    then: (resolve: any) => Promise.resolve({ data: matches, error }).then(resolve),
  }
  const supabase: any = { from: vi.fn(() => b) }
  return supabase
}

describe('resolveContact', () => {
  it('TC-CT-01: resolves single match', async () => {
    const supabase = createMock([
      { id: 'c1', name: 'John Doe', email: 'john@example.com', role: 'colleague', organization: 'Acme' },
    ])
    const result = await resolveContact(supabase, 'user-1', 'John')
    expect(result.resolved).toBe(true)
    if (result.resolved) {
      expect(result.contact.email).toBe('john@example.com')
    }
  })

  it('TC-CT-02: returns unresolved when no matches', async () => {
    const supabase = createMock([])
    const result = await resolveContact(supabase, 'user-1', 'Nobody')
    expect(result.resolved).toBe(false)
  })

  it('TC-CT-03: returns unresolved with candidates on multiple matches', async () => {
    const supabase = createMock([
      { id: 'c1', name: 'John A', email: 'a@ex.com', role: null, organization: null },
      { id: 'c2', name: 'John B', email: 'b@ex.com', role: null, organization: null },
    ])
    const result = await resolveContact(supabase, 'user-1', 'John')
    expect(result.resolved).toBe(false)
    if (!result.resolved) {
      expect(result.candidates).toHaveLength(2)
    }
  })

  it('TC-CT-04: handles DB error gracefully', async () => {
    const supabase = createMock([], { message: 'table not found' })
    const result = await resolveContact(supabase, 'user-1', 'John')
    expect(result.resolved).toBe(false)
  })
})
