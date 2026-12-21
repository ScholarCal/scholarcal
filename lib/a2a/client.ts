import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { issueAit } from '@/lib/claw/ait'
import { buildCanonicalRequest, sha256Base64url } from '@/lib/claw/canonical'
import { signBytes } from '@/lib/claw/keys'
import { getRegistryConfig } from '@/lib/claw/registryKeys'
import type { A2ATask, AgentCard, JsonRpcResponse } from './types'

const cardSchema = z.object({
  protocolVersion: z.string(), name: z.string(), description: z.string().optional().default(''),
  url: z.string().url(), version: z.string(),
  capabilities: z.object({ streaming: z.boolean(), pushNotifications: z.boolean() }),
  defaultInputModes: z.array(z.string()), defaultOutputModes: z.array(z.string()),
  securitySchemes: z.record(z.object({ type: z.string(), scheme: z.string().optional(), description: z.string().optional(), protocol: z.string().optional() })),
  security: z.array(z.record(z.array(z.string()))),
  skills: z.array(z.object({ id: z.string(), name: z.string(), description: z.string(), tags: z.array(z.string()), examples: z.array(z.string()).optional() })),
})

function publicHttpsOrigin(raw: string): URL {
  const url = new URL(raw)
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('A2A peer origin must be public HTTPS')
  const host = url.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1'
    || host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('169.254.')) {
    throw new Error('A2A peer origin must be public HTTPS')
  }
  return new URL(url.origin)
}

export function parsePeerAgentCard(origin: string, value: unknown): AgentCard {
  const expectedOrigin = publicHttpsOrigin(origin)
  const parsed = cardSchema.safeParse(value)
  if (!parsed.success) throw new Error('Peer returned an invalid Agent Card')
  const endpoint = new URL(parsed.data.url)
  if (endpoint.protocol !== 'https:' || endpoint.origin !== expectedOrigin.origin) throw new Error('Agent Card endpoint must use the paired origin')
  if (!parsed.data.skills.some((skill) => skill.id === 'schedule_meeting')) throw new Error('Peer does not advertise schedule_meeting')
  if (!parsed.data.securitySchemes.clawdentity || !parsed.data.security.some((entry) => 'clawdentity' in entry)) {
    throw new Error('Peer does not advertise Clawdentity authentication')
  }
  return parsed.data as AgentCard
}

export async function discoverPeerAgentCard(
  origin: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<AgentCard> {
  const safeOrigin = publicHttpsOrigin(origin)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 3_000)
  try {
    const response = await (options.fetchImpl ?? fetch)(new URL('/.well-known/agent.json', safeOrigin), {
      headers: { Accept: 'application/json' }, redirect: 'error', signal: controller.signal,
    })
    if (!response.ok) throw new Error(`Agent Card returned ${response.status}`)
    return parsePeerAgentCard(safeOrigin.origin, await response.json())
  } finally { clearTimeout(timer) }
}

async function signedHeaders(input: { db: SupabaseClient; localDid: string; url: URL; rawBody: string }): Promise<Record<string, string>> {
  const config = getRegistryConfig()
  const { data: identity } = await (input.db as any).from('claw_agent_identities')
    .select('id, did, owner_did, name, framework, public_key, status').eq('did', input.localDid).maybeSingle()
  if (!identity || identity.status !== 'active') throw new Error('Local Clawdentity agent is unavailable')
  const { data: secret } = await (input.db as any).from('claw_agent_secrets')
    .select('private_key').eq('identity_id', identity.id).maybeSingle()
  if (!secret?.private_key) throw new Error('Local Clawdentity signing key is unavailable')
  const ait = await issueAit({
    registryJwk: config.jwk, kid: config.kid, issuer: config.issuer,
    agentDid: identity.did, ownerDid: identity.owner_did, name: identity.name,
    framework: identity.framework, agentPublicKey: identity.public_key,
  })
  const timestamp = Math.floor(Date.now() / 1000)
  const nonce = crypto.randomUUID()
  const bodyHash = sha256Base64url(input.rawBody)
  const canonical = buildCanonicalRequest({ method: 'POST', pathWithQuery: `${input.url.pathname}${input.url.search}`, timestamp, nonce, bodySha256: bodyHash })
  const proof = signBytes(new TextEncoder().encode(canonical), { publicKey: identity.public_key, privateKey: secret.private_key })
  return {
    'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Claw ${ait}`,
    'X-Claw-Timestamp': String(timestamp), 'X-Claw-Nonce': nonce,
    'X-Claw-Body-SHA256': bodyHash, 'X-Claw-Proof': proof,
  }
}

async function callPeer(input: {
  db: SupabaseClient; localDid: string; endpoint: string; method: string; params: Record<string, unknown>;
  fetchImpl?: typeof fetch; timeoutMs?: number;
}): Promise<unknown> {
  const url = new URL(input.endpoint)
  const rawBody = JSON.stringify({ jsonrpc: '2.0', id: crypto.randomUUID(), method: input.method, params: input.params })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 8_000)
  try {
    const response = await (input.fetchImpl ?? fetch)(url, {
      method: 'POST', headers: await signedHeaders({ db: input.db, localDid: input.localDid, url, rawBody }),
      body: rawBody, redirect: 'error', signal: controller.signal,
    })
    if (!response.ok) throw new Error(`A2A peer returned ${response.status}`)
    const payload = await response.json() as JsonRpcResponse
    if ('error' in payload) throw new Error(payload.error.message)
    return payload.result
  } finally { clearTimeout(timer) }
}

export async function sendMeetingProposal(input: {
  db: SupabaseClient; localDid: string; peerDid: string; endpoint: string;
  title: string; durationMinutes: number; proposedTimes: Array<{ start: string; end: string }>;
  senderContactEmail?: string; timezone?: string; message?: string;
}): Promise<A2ATask> {
  return await callPeer({
    db: input.db, localDid: input.localDid, endpoint: input.endpoint, method: 'message/send',
    params: {
      toAgentDid: input.peerDid,
      message: { role: 'user', messageId: crypto.randomUUID(), parts: [{ kind: 'data', data: {
        skill: 'schedule_meeting', title: input.title, durationMinutes: input.durationMinutes,
        proposedTimes: input.proposedTimes, senderContactEmail: input.senderContactEmail,
        timezone: input.timezone ?? 'UTC', message: input.message,
      } }] },
    },
  }) as A2ATask
}

export async function getPeerTask(input: {
  db: SupabaseClient; localDid: string; peerDid: string; endpoint: string; taskId: string;
}): Promise<A2ATask> {
  return await callPeer({
    db: input.db, localDid: input.localDid, endpoint: input.endpoint, method: 'tasks/get',
    params: { toAgentDid: input.peerDid, id: input.taskId },
  }) as A2ATask
}

const RETRY_DELAYS = [1, 2, 5, 15, 30]
export function retryDelayMinutes(attempt: number): number {
  return RETRY_DELAYS[Math.min(Math.max(0, attempt), RETRY_DELAYS.length - 1)]
}
