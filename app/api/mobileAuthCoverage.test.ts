import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Guards the seam between how the mobile app authenticates and how routes read
 * credentials.
 *
 * `mobile/src/lib/api.ts` sends `Authorization: Bearer <supabase access_token>`.
 * `createClient()` in lib/supabase/server.ts reads cookies and never looks at
 * that header, so a route built only on it answers every mobile request with
 * 401. Nothing fails at build time and nothing fails in a desktop browser; the
 * only symptom is a screen that renders empty with an "Unauthorized" banner,
 * which is exactly how the Contacts tab shipped broken.
 *
 * This asserts the surfaces the app actually calls stay reachable from it.
 * Routes outside that set are deliberately not covered: most of the API is
 * desktop-only and cookie auth is correct there.
 */

const ROOT = path.resolve(__dirname, '..', '..')

/** Directories whose routes the mobile app calls and must be able to reach. */
const MOBILE_REACHABLE_DIRS = [
  'app/api/contacts',
  'app/api/calendar-invitations',
]

/** Individual routes the mobile app calls that live outside those trees. */
const MOBILE_REACHABLE_FILES = [
  'app/api/agent/messages/route.ts',
]

function routeFilesUnder(dir: string): string[] {
  const abs = path.join(ROOT, dir)
  if (!fs.existsSync(abs)) return []
  const found: string[] = []
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const next = path.join(current, entry.name)
      if (entry.isDirectory()) walk(next)
      else if (entry.name === 'route.ts') found.push(path.relative(ROOT, next))
    }
  }
  walk(abs)
  return found
}

function acceptsBearer(relPath: string): boolean {
  const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8')
  return src.includes('authenticateRequest')
    || src.includes('readBearerToken')
    || src.includes('validateApiKeyFromHeader')
}

const ROUTES = [
  ...MOBILE_REACHABLE_DIRS.flatMap(routeFilesUnder),
  ...MOBILE_REACHABLE_FILES,
].sort()

describe('routes the mobile app calls accept bearer tokens', () => {
  it('TC-MAUTH-01: the guarded set is non-empty, so this test cannot pass vacuously', () => {
    expect(ROUTES.length).toBeGreaterThan(8)
  })

  it.each(ROUTES)('TC-MAUTH-02: %s authenticates without relying on cookies', (relPath) => {
    expect(acceptsBearer(relPath)).toBe(true)
  })

  it('TC-MAUTH-03: no guarded route still authenticates only through createClient', () => {
    // createClient may legitimately remain for admin work or a type position.
    // What must not remain is a route whose *only* auth path is the cookie one.
    const cookieOnly = ROUTES.filter((relPath) => {
      const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8')
      return src.includes('supabase.auth.getUser()') && !acceptsBearer(relPath)
    })
    expect(cookieOnly).toEqual([])
  })

  it('TC-MAUTH-04: mobile still sends a bearer token, so the guard stays meaningful', () => {
    // If the client ever moves to cookies this whole file should be revisited
    // rather than silently continuing to assert the wrong thing.
    const client = fs.readFileSync(path.join(ROOT, 'mobile/src/lib/api.ts'), 'utf8')
    expect(client).toContain('Authorization')
    expect(client).toContain('Bearer')
  })
})
