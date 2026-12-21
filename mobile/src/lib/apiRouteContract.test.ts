import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Every API call the phone makes must land on a route that exists and answers
 * that method.
 *
 * The app and the API ship separately, so a call to a path the server never
 * had (a "Coordinate a time" button posting to /coordinate, a meeting delete
 * sent to a route with no DELETE handler) compiles, renders, and fails only on
 * a device with a 404/405 the person reads as "try again". This reads the
 * mobile source and the Next.js route tree and fails on any call without a
 * handler.
 */

const ROOT = path.resolve(__dirname, '../../..')
const MOBILE_SRC = path.join(ROOT, 'mobile', 'src')
const API_ROOT = path.join(ROOT, 'app', 'api')

type Call = { file: string; method: string; path: string }

/**
 * Calls whose route is in an open PR, keyed by `METHOD path` as written in the
 * source. Each entry must name the PR that adds the route, and that PR has to
 * merge first. Remove the entry once the route is on main; the second test
 * fails if an entry is left behind after it resolves.
 */
const PENDING_ROUTES: Record<string, string> = {
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

/** `apiJson(...)` defaults to GET unless an init with `method:` follows. */
function collectCalls(): Call[] {
  const calls: Call[] = []
  const pattern = /\b(apiJson|postJson|patchJson|deleteJson|postForm)\s*(?:<[^()]*?>)?\(\s*(['`])(\/api\/[^'`]*)\2([^)]*)/g
  for (const file of walk(MOBILE_SRC)) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(pattern)) {
      const [, helper, , rawPath, rest] = match
      let method = 'GET'
      if (helper === 'postJson' || helper === 'postForm') method = 'POST'
      else if (helper === 'patchJson') method = 'PATCH'
      else if (helper === 'deleteJson') method = 'DELETE'
      else {
        const explicit = rest.match(/method:\s*['"]([A-Z]+)['"]/)
        if (explicit) method = explicit[1]
      }
      calls.push({ file: path.relative(ROOT, file), method, path: rawPath })
    }
  }
  return calls
}

/**
 * Resolves `/api/a/${x}/b${query}` against app/api. A segment that is wholly
 * `${...}` is a path parameter: it matches a `[param]` directory, or any static
 * one (`/api/integrations/${provider}/sync` → google/sync). A `${...}` glued to
 * the end of a static segment is a query string and is dropped.
 */
function resolveRoute(apiPath: string): string | null {
  const segments = apiPath
    .split('?')[0]
    .replace(/^\/api\/?/, '')
    .split('/')
    .filter(Boolean)
    .map((segment) => (/^\$\{[^}]*\}$/.test(segment) ? segment : segment.replace(/\$\{[^}]*\}$/, '')))
    .filter(Boolean)

  const walkFrom = (dir: string, rest: string[]): string | null => {
    if (rest.length === 0) {
      const route = path.join(dir, 'route.ts')
      return existsSync(route) ? route : null
    }
    const [segment, ...tail] = rest
    if (!segment.startsWith('${')) {
      if (existsSync(path.join(dir, segment))) {
        const found = walkFrom(path.join(dir, segment), tail)
        if (found) return found
      }
    }
    const children = readdirSync(dir).filter((name) => statSync(path.join(dir, name)).isDirectory())
    const dynamic = children.filter((name) => /^\[[^\]]+\]$/.test(name))
    const candidates = segment.startsWith('${') ? [...dynamic, ...children.filter((name) => !dynamic.includes(name))] : dynamic
    for (const name of candidates) {
      const found = walkFrom(path.join(dir, name), tail)
      if (found) return found
    }
    return null
  }
  return walkFrom(API_ROOT, segments)
}

describe('mobile API calls resolve to real routes', () => {
  const calls = collectCalls()

  it('finds the calls it is meant to check', () => {
    expect(calls.length).toBeGreaterThan(20)
    expect(calls.some((call) => call.path.startsWith('/api/calendars/'))).toBe(true)
  })

  it('every call has a route file exporting that method', () => {
    const broken = calls.filter((call) => !PENDING_ROUTES[`${call.method} ${call.path}`]).flatMap((call) => {
      const route = resolveRoute(call.path)
      if (!route) return [`${call.method} ${call.path} (${call.file}): no route`]
      const source = readFileSync(route, 'utf8')
      const exported = new RegExp(`export\\s+(async\\s+function|const|function)\\s+${call.method}\\b`).test(source)
        || new RegExp(`export\\s*\\{[^}]*\\b${call.method}\\b`).test(source)
      return exported ? [] : [`${call.method} ${call.path} (${call.file}): ${path.relative(ROOT, route)} has no ${call.method}`]
    })
    expect(broken).toEqual([])
  })

  it('every route the phone calls accepts a bearer token', () => {
    // The phone sends Authorization: Bearer and no cookies, so a handler that
    // only reads the cookie session answers it 401.
    const cookieOnly = new Set<string>()
    for (const call of calls) {
      if (PENDING_ROUTES[`${call.method} ${call.path}`]) continue
      const route = resolveRoute(call.path)
      if (!route) continue
      const source = readFileSync(route, 'utf8')
      // Contract routes select session or API-key auth in their shared factory.
      const handler = source.includes("from '@/lib/contracts/http'") && /route\('[a-z]+'\)/.test(source)
        ? readFileSync(path.join(ROOT, 'lib/contracts/http.ts'), 'utf8') : source
      const bearerAware = /authenticateRequest|readBearerToken|getBearer|authorization/i.test(handler)
      if (!bearerAware) cookieOnly.add(`${call.method} ${path.relative(ROOT, route)}`)
    }
    expect([...cookieOnly]).toEqual([])
  })

  it('pending entries are still pending and still called', () => {
    for (const key of Object.keys(PENDING_ROUTES)) {
      const call = calls.find((candidate) => `${candidate.method} ${candidate.path}` === key)
      expect(call, `${key} is no longer called; drop it from PENDING_ROUTES`).toBeDefined()
      expect(resolveRoute(call!.path), `${key} now resolves; drop it from PENDING_ROUTES`).toBeNull()
    }
  })
})
