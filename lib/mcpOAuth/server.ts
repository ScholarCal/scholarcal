import { createAdminClient } from '@/lib/supabase/admin'
import { randomBytes, createHash } from 'node:crypto'
import { documentClient, parseClient } from './client'
import { hashApiKey } from '@/lib/auth/apiKey'
export const secret = (prefix = '') => prefix + randomBytes(32).toString('base64url')
export const db = () => createAdminClient() as any
export async function rpc(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await db().rpc('mcp_' + name, args)
  if (error) throw Error('server_error')
  return data
}
export async function allowed(key: string, maximum: number, seconds: number) {
  return rpc('limit', { k: hashApiKey(key), maximum, seconds })
}
export function pkce(verifier: string) {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw Error('invalid_grant')
  return createHash('sha256').update(verifier).digest('base64url')
}
export async function client(id: string) {
  if (id.startsWith('https://')) return documentClient(id)
  if (!/^sc_client_[\w-]{43}$/.test(id)) throw Error('invalid_client')
  await rpc('prune')
  const { data } = await db().from('oauth_clients').select('metadata').eq('id', id).single()
  return parseClient(data?.metadata)
}
export const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
  })
export const fail = (error: string, status = 400) => reply({ error }, status)
export function unique(q: URLSearchParams) {
  if (new Set(q.keys()).size !== Array.from(q.keys()).length) throw Error('invalid_request')
  return q
}
