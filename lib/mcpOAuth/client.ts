import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'
import { resources, scopes } from './config'

export function validRedirect(raw: string) {
  try {
    const u = new URL(raw)
    return (
      raw.length <= 2048 &&
      !/[\s\\#]/.test(raw) &&
      !u.username &&
      !u.password &&
      (/^https:\/\/[^/]/.test(raw) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|\?|$)/.test(raw))
    )
  } catch {
    return false
  }
}
export function matches(raw: string, registered: string[]) {
  if (!validRedirect(raw)) return false
  const strip = (s: string) => s.replace(/^(http:\/\/(?:localhost|127\.0\.0\.1)):\d+/, '$1')
  return registered.some((r) => strip(r) === strip(raw))
}
export function parseClient(input: unknown, id?: string) {
  const m = input as Record<string, unknown>
  if (
    !m ||
    m.client_secret !== undefined ||
    (Array.isArray(m.grant_types) &&
      m.grant_types.some((g) => !['authorization_code', 'refresh_token'].includes(g))) ||
    (id && m.client_id !== id) ||
    (m.token_endpoint_auth_method === undefined && !id ? 'none' : m.token_endpoint_auth_method) !== 'none' ||
    typeof m.client_name !== 'string' ||
    !Array.isArray(m.redirect_uris) ||
    !m.redirect_uris.length ||
    (!id && m.redirect_uris.length > 5) ||
    !m.redirect_uris.every((r) => typeof r === 'string' && validRedirect(r))
  )
    throw Error('invalid_client_metadata')
  const name = m.client_name
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, 64)
  if (!name) throw Error('invalid_client_metadata')
  return { client_name: name, redirect_uris: m.redirect_uris as string[], token_endpoint_auth_method: 'none' }
}
export function authorization(q: URLSearchParams, m: ReturnType<typeof parseClient>) {
  const redirect = q.get('redirect_uri') || '',
    resource = q.get('resource') || '',
    challenge = q.get('code_challenge') || ''
  if (!matches(redirect, m.redirect_uris)) throw Error('invalid_redirect_uri')
  if (!resources.includes(resource)) throw Error('invalid_target')
  if (
    q.get('response_type') !== 'code' ||
    !q.get('state') ||
    q.get('code_challenge_method') !== 'S256' ||
    !/^[\w-]{43}$/.test(challenge)
  )
    throw Error('invalid_request')
  const requested = scopes.filter((s) => !q.has('scope') || q.get('scope')!.split(' ').includes(s))
  if (!requested.length) throw Error('invalid_scope')
  return {
    client: q.get('client_id'),
    name: m.client_name,
    host: new URL(redirect).host,
    redirect,
    resource,
    challenge,
    state: q.get('state'),
    scopes: requested,
    local: m.redirect_uris.every((r) => r.startsWith('http:')),
  }
}
export function publicAddress(ip: string) {
  const a = ipaddr.parse(ip)
  return a.range() === 'unicast' && (a.kind() === 'ipv4' || /^[23]/.test(a.toNormalizedString()))
}
const cache = new Map<string, { until: number; client: ReturnType<typeof parseClient> }>()
export async function documentClient(id: string) {
  const hit = cache.get(id)
  if (hit && hit.until > Date.now()) return hit.client
  const u = new URL(id)
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    u.hash ||
    isIP(u.hostname.replace(/[\[\]]/g, '')) ||
    id.length > 2048
  )
    throw Error('invalid_client')
  const signal = AbortSignal.timeout(5000)
  const { address, family } = await Promise.race([
    lookup(u.hostname, { family: 4 }),
    new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(Error('timeout')))),
  ])
  if (!publicAddress(address)) throw Error('invalid_client')
  // Connect to the checked address directly. Keep SNI and certificate checks on the original name.
  return new Promise<ReturnType<typeof parseClient>>((resolve, reject) => {
    get(
      {
        hostname: address,
        family,
        servername: u.hostname,
        headers: { Host: u.host, Accept: 'application/json' },
        path: u.pathname + u.search,
        signal,
        agent: false,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.destroy()
          reject(Error('invalid_client'))
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        res
          .on('error', reject)
          .on('data', (b: Buffer) => {
            if ((size += b.length) > 65536) res.destroy(Error('oversize'))
            else chunks.push(b)
          })
          .on('end', () => {
            try {
              const client = parseClient(JSON.parse(Buffer.concat(chunks).toString()), id)
              const cc = res.headers['cache-control'] || ''
              const age =
                Math.min(86400, Number(cc.match(/(?:^|,)\s*max-age=(\d+)/i)?.[1] || 0)) -
                Number(res.headers.age || 0)
              if (age > 0 && !/no-store|private|no-cache/i.test(cc)) {
                if (cache.size >= 256) cache.delete(cache.keys().next().value!)
                cache.set(id, { client, until: Date.now() + age * 1000 })
              }
              resolve(client)
            } catch (e) {
              reject(e)
            }
          })
      }
    ).on('error', reject)
  })
}
