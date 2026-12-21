import { describe, expect, it, vi } from 'vitest'

import { fetchAuthUser, fetchAuthUserEmail, fetchAuthUsers } from './authUserLookup'

const ETHAN = { id: 'user-ethan', email: 'ethan@example.com', user_metadata: { full_name: 'Ethan Risden' } }
const HANNA = { id: 'user-hanna', email: 'hanna@example.com', user_metadata: { full_name: 'Hanna' } }

/** A service-role client: can read anybody. */
function adminClient(users: Record<string, unknown>) {
  return {
    auth: {
      admin: {
        getUserById: vi.fn(async (id: string) => ({ data: { user: users[id] ?? null } })),
      },
    },
  }
}

/** A request-scoped client: knows only whoever is signed in. */
function sessionClient(signedIn: unknown) {
  return { auth: { getUser: vi.fn(async () => ({ data: { user: signedIn } })) } }
}

describe('fetchAuthUser', () => {
  it('TC-AUL-01: reads a user through the admin API', async () => {
    expect(await fetchAuthUser(adminClient({ 'user-ethan': ETHAN }), 'user-ethan')).toEqual(ETHAN)
  })

  it('TC-AUL-02: falls back to the session when there is no admin API', async () => {
    expect(await fetchAuthUser(sessionClient(ETHAN), 'user-ethan')).toEqual(ETHAN)
  })

  it('TC-AUL-03: never returns somebody else’s record', async () => {
    // The session belongs to Hanna; asking for Ethan must not answer with Hanna.
    // The old signature lookup made exactly this mistake shape, and a wrong
    // answer here signs an email with the wrong person's name.
    expect(await fetchAuthUser(sessionClient(HANNA), 'user-ethan')).toBeNull()
  })

  it('TC-AUL-04: a throwing admin call falls through rather than propagating', async () => {
    const client = {
      auth: {
        admin: { getUserById: vi.fn(async () => { throw new Error('not permitted') }) },
        getUser: vi.fn(async () => ({ data: { user: ETHAN } })),
      },
    }
    expect(await fetchAuthUser(client, 'user-ethan')).toEqual(ETHAN)
  })

  it('TC-AUL-05: an unusable client resolves to null instead of throwing', async () => {
    // Every caller degrades: a missing name drops a sign-off, a missing roster
    // entry shows initials. None of them should take down the request.
    await expect(fetchAuthUser(null, 'user-ethan')).resolves.toBeNull()
    await expect(fetchAuthUser({}, 'user-ethan')).resolves.toBeNull()
  })

  it('TC-AUL-06: an empty id short-circuits without calling out', async () => {
    const client = adminClient({})
    expect(await fetchAuthUser(client, '')).toBeNull()
    expect(client.auth.admin.getUserById).not.toHaveBeenCalled()
  })
})

describe('fetchAuthUsers', () => {
  it('TC-AUL-07: resolves a roster and omits the users it cannot read', async () => {
    const found = await fetchAuthUsers(adminClient({ 'user-ethan': ETHAN }), ['user-ethan', 'user-ghost'])
    expect(found.get('user-ethan')).toEqual(ETHAN)
    expect(found.has('user-ghost')).toBe(false)
  })

  it('TC-AUL-08: looks each distinct id up once', async () => {
    const client = adminClient({ 'user-ethan': ETHAN, 'user-hanna': HANNA })
    await fetchAuthUsers(client, ['user-ethan', 'user-hanna', 'user-ethan', ''])
    expect(client.auth.admin.getUserById).toHaveBeenCalledTimes(2)
  })

  it('TC-AUL-09: an empty roster does no work', async () => {
    const client = adminClient({})
    expect((await fetchAuthUsers(client, [])).size).toBe(0)
    expect(client.auth.admin.getUserById).not.toHaveBeenCalled()
  })
})

describe('fetchAuthUserEmail', () => {
  it('TC-AUL-10: returns the trimmed address, or null when there is none', async () => {
    expect(await fetchAuthUserEmail(adminClient({ 'user-ethan': ETHAN }), 'user-ethan')).toBe('ethan@example.com')
    expect(await fetchAuthUserEmail(adminClient({ 'user-x': { id: 'user-x', email: '  ' } }), 'user-x')).toBeNull()
    expect(await fetchAuthUserEmail(adminClient({}), 'user-ghost')).toBeNull()
  })
})
