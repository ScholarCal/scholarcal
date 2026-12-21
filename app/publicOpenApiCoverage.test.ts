import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * API-017: /openapi.yaml (docs/api/scholarcal-openapi.yaml) is the public agent
 * contract. Every operation exported by a route under app/api/public/v1 must be
 * documented there, and the file must not list session-only, OAuth, webhook or
 * board-firmware routes. Adding a public route without an OpenAPI entry fails
 * this test.
 */

const ROOT = process.cwd()
const PUBLIC_DIR = join(ROOT, 'app', 'api', 'public', 'v1')
const OPENAPI = 'docs/api/scholarcal-openapi.yaml'
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

/** Non-/api/public/v1 operations that are part of the agent contract (API-key auth). */
const EXTRA_PUBLIC = new Set([
  'POST /api/mcp', // remote MCP endpoint
  'GET /api/assistant/workflow/{}', // MCP get_workflow reads workflow status with agent:read
])

const normalize = (op: string) => op.replace(/\{[^}]+\}/g, '{}')

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return routeFiles(full)
    return entry.name === 'route.ts' ? [full] : []
  })
}

function publicRouteOperations(): string[] {
  return routeFiles(PUBLIC_DIR).flatMap((file) => {
    const source = readFileSync(file, 'utf8')
    const methods = new Set<string>()
    for (const match of source.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)) {
      methods.add(match[1])
    }
    for (const match of source.matchAll(/export\s*\{([^}]*)\}/g)) {
      for (const name of match[1].split(',').map((part) => part.trim().split(/\s+as\s+/).pop() ?? '')) {
        if ((METHODS as readonly string[]).includes(name)) methods.add(name)
      }
    }
    const route = relative(join(ROOT, 'app'), file.slice(0, -'route.ts'.length - 1))
      .split(sep)
      .join('/')
      .replace(/\[([^\]]+)\]/g, '{$1}')
    return [...methods].map((method) => `${method} /${route}`)
  })
}

type Operation = { op: string; block: string }

function documentedOperations(): Operation[] {
  const text = readFileSync(join(ROOT, OPENAPI), 'utf8').replace(/\r\n/g, '\n')
  const paths = text.slice(text.indexOf('\npaths:\n'), text.indexOf('\ncomponents:\n'))
  const operations: Operation[] = []
  let path = ''
  let current: Operation | null = null
  for (const line of paths.split('\n')) {
    const pathMatch = /^ {2}(\/\S*):\s*$/.exec(line)
    if (pathMatch) {
      path = pathMatch[1]
      current = null
      continue
    }
    const methodMatch = /^ {4}(get|post|put|patch|delete):\s*$/.exec(line)
    if (methodMatch) {
      current = { op: `${methodMatch[1].toUpperCase()} ${path}`, block: '' }
      operations.push(current)
      continue
    }
    if (/^ {4}\S/.test(line)) current = null
    else if (current) current.block += `${line}\n`
  }
  return operations
}

describe('API-017 public OpenAPI covers every public route', () => {
  const routes = publicRouteOperations()
  const documented = documentedOperations()
  const documentedSet = new Set(documented.map(({ op }) => normalize(op)))

  it('TC-API-017-01: finds the public routes and the OpenAPI operations', () => {
    expect(routes.length).toBeGreaterThanOrEqual(46)
    expect(documented.length).toBeGreaterThanOrEqual(46)
  })

  it('TC-API-017-02: every app/api/public/v1 operation has an OpenAPI entry', () => {
    const missing = routes.filter((op) => !documentedSet.has(normalize(op)))
    expect(missing, `Add these to ${OPENAPI}`).toEqual([])
  })

  it('TC-API-017-03: the public file lists no route that does not exist', () => {
    const routeSet = new Set(routes.map(normalize))
    const stale = documented
      .map(({ op }) => op)
      .filter((op) => op.includes(' /api/public/v1/') && !routeSet.has(normalize(op)))
    expect(stale).toEqual([])
  })

  it('TC-API-017-04: only public v1, MCP and the workflow status read are documented, all with API-key auth', () => {
    const outside = documented
      .map(({ op }) => op)
      .filter((op) => !op.includes(' /api/public/v1/') && !EXTRA_PUBLIC.has(normalize(op)))
    expect(outside, 'Session-only, OAuth, webhook and firmware routes belong in docs/api/scholarcal-internal-openapi.yaml').toEqual([])
    const noKey = documented.filter(({ block }) => !block.includes('scholarCalApiKey')).map(({ op }) => op)
    expect(noKey).toEqual([])
  })

  it('TC-API-017-05: the MCP operation names every registered tool', () => {
    const registry = readFileSync(join(ROOT, 'packages/scholarcal-mcp-tools/src/index.ts'), 'utf8')
    const tools = [...registry.matchAll(/registerTool\('([a-z_]+)'/g)].map((match) => match[1])
    const mcp = documented.find(({ op }) => op === 'POST /api/mcp')
    expect(tools.length).toBeGreaterThan(0)
    expect(tools.filter((tool) => !mcp?.block.includes(tool))).toEqual([])
  })

  it('TKT-002: documents the owner-only support actions for both HTTP and MCP', () => {
    // The support tools register in a loop, so the literal registerTool check misses them.
    const actions = [
      'list_support_tickets', 'get_support_ticket', 'reply_support_ticket',
      'update_support_ticket', 'link_ticket_to_pr', 'close_support_ticket',
    ]
    for (const op of ['POST /api/public/v1/support', 'POST /api/mcp']) {
      const block = documented.find(entry => entry.op === op)?.block ?? ''
      expect(actions.filter(action => !block.includes(action)), op).toEqual([])
    }
  })

  it('MKT-003 documents all live commands on HTTP and MCP', () => {
    const actions = [
      'search_scholarcal_product',
      'list_live_escalations',
      'claim_live_escalation',
      'post_live_message',
      'release_live_escalation',
    ]
    for (const op of ['POST /api/public/v1/live', 'POST /api/mcp']) {
      const block = documented.find(entry => entry.op === op)?.block ?? ''
      expect(actions.filter(action => !block.includes(action)), op).toEqual([])
    }
  })
})
