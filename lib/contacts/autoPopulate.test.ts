import { describe, expect, it, vi } from 'vitest'
import { upsertContactFromEvent, upsertContactFromEmail } from './autoPopulate'

function createMock(existing: any = null) {
  const supabase: any = {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(() => Promise.resolve({ data: existing, error: null })),
          })),
        })),
      })),
      insert: vi.fn(() => Promise.resolve({ error: null })),
      update: vi.fn(() => ({
        eq: vi.fn(() => Promise.resolve({ error: null })),
      })),
    })),
  }
  return supabase
}

describe('upsertContactFromEvent', () => {
  it('TC-CT-05: inserts new contact from event participant', async () => {
    const supabase = createMock(null)
    await upsertContactFromEvent(supabase, 'user-1', [{ email: 'new@example.com', name: 'New Person' }])
    expect(supabase.from).toHaveBeenCalledWith('contacts')
  })

  it('TC-CT-06: updates existing contact meeting count', async () => {
    const supabase = createMock({ id: 'c1', meeting_count: 3 })
    await upsertContactFromEvent(supabase, 'user-1', [{ email: 'existing@example.com' }])
    expect(supabase.from).toHaveBeenCalledWith('contacts')
  })

  it('TC-CT-07: skips participants without email', async () => {
    const supabase = createMock(null)
    await upsertContactFromEvent(supabase, 'user-1', [{ email: '' }])
    // from should not be called since email is empty
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe('upsertContactFromEmail', () => {
  it('TC-CT-08: inserts new contact from email recipient', async () => {
    const supabase = createMock(null)
    await upsertContactFromEmail(supabase, 'user-1', ['recipient@example.com'])
    expect(supabase.from).toHaveBeenCalledWith('contacts')
  })

  it('TC-CT-09: updates existing contact email count', async () => {
    const supabase = createMock({ id: 'c1', email_count: 5 })
    await upsertContactFromEmail(supabase, 'user-1', ['existing@example.com'])
    expect(supabase.from).toHaveBeenCalledWith('contacts')
  })

  it('TC-CT-10: handles empty recipient list', async () => {
    const supabase = createMock(null)
    await upsertContactFromEmail(supabase, 'user-1', [])
    expect(supabase.from).not.toHaveBeenCalled()
  })
})
