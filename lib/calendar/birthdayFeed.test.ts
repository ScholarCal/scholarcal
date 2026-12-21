import { describe, expect, it, vi } from 'vitest'
import { loadBirthdayPeople } from './birthdayFeed'

const USER = 'user-1'

function client({ shared, contacts }: { shared?: unknown; contacts?: unknown }) {
  return {
    rpc: vi.fn(async (name: string) => {
      if (shared instanceof Error) throw shared
      return { data: name === 'contact_birthdays' ? shared ?? [] : [], error: null }
    }),
    from: vi.fn(() => ({
      select: () => ({
        eq: async () => {
          if (contacts instanceof Error) throw contacts
          return { data: contacts ?? [], error: null }
        },
      }),
    })),
  }
}

describe('loadBirthdayPeople', () => {
  it('TC-BDAY-10: includes the owner, shared contacts, and typed contact dates', async () => {
    const people = await loadBirthdayPeople(
      client({
        shared: [{ contact_user_id: 'u2', name: 'Joseph', birthday: '1999-11-21' }],
        contacts: [{ id: 'c9', name: 'Mum', birthday: '1970-04-02' }, { id: 'c8', name: 'No date', birthday: null }],
      }),
      USER,
      { birthday: '2004-03-09' },
    )
    expect(people).toEqual([
      { key: USER, name: 'You', birthday: '2004-03-09', self: true },
      { key: 'user:u2', name: 'Joseph', birthday: '1999-11-21' },
      { key: 'contact:c9', name: 'Mum', birthday: '1970-04-02' },
    ])
  })

  it('TC-BDAY-11: a birthday shared by the person wins over a date typed for them', async () => {
    const people = await loadBirthdayPeople(
      client({
        shared: [{ contact_user_id: 'u2', name: 'Joseph', birthday: '1999-11-21' }],
        contacts: [{ id: 'c1', name: 'joseph', birthday: '1999-01-01' }],
      }),
      USER,
      {},
    )
    expect(people).toEqual([{ key: 'user:u2', name: 'Joseph', birthday: '1999-11-21' }])
  })

  it('TC-BDAY-12: a failing lookup never takes the calendar down with it', async () => {
    const people = await loadBirthdayPeople(
      client({ shared: new Error('rpc missing'), contacts: new Error('offline') }),
      USER,
      { birthday: '2004-03-09' },
    )
    expect(people).toEqual([{ key: USER, name: 'You', birthday: '2004-03-09', self: true }])
  })

  it('TC-BDAY-13: no birthday anywhere means nothing to draw', async () => {
    expect(await loadBirthdayPeople(client({}), USER, undefined)).toEqual([])
  })
  it('TC-BDAY-14: works with a Supabase-style thenable that has no .catch', async () => {
    // The real builder is a thenable, not a Promise. Calling .catch on it threw,
    // which skipped every birthday in the feed.
    const thenable = (value: unknown) => ({ then: (resolve: (v: unknown) => void) => resolve(value) })
    const supabase = {
      rpc: () => thenable({ data: [{ contact_user_id: 'u2', name: 'Joseph', birthday: '1999-11-21' }], error: null }),
      from: () => ({ select: () => ({ eq: () => thenable({ data: [], error: null }) }) }),
    }
    const people = await loadBirthdayPeople(supabase as never, USER, { birthday: '2004-03-09' })
    expect(people.map((person) => person.key)).toEqual([USER, 'user:u2'])
  })
})
