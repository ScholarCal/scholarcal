import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { authenticateAgentKey, type AgentScope } from '@/lib/publicApi/agentAuth'
import { createAdminClient } from '@/lib/supabase/admin'

export type HardwareParams = { params: Promise<{ id: string }> }
export const digest = (secret: string) => createHash('sha256').update(secret).digest('hex')
export const capabilities = z.array(z.enum(['light', 'speaker'])).min(1).max(2)
  .refine(values => new Set(values).size === values.length)

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store', ...headers } })
}

const errors = {
  INVALID_INPUT: [400, 'Invalid hardware request'],
  UNSUPPORTED_ACTION: [400, 'Unsupported hardware action'],
  INVALID_PAIRING: [400, 'Invalid or expired pairing code or incompatible board'],
  UNAUTHORIZED: [401, 'Authentication required'],
  NOT_FOUND: [404, 'Hardware resource unavailable'],
  CAPABILITY_MISSING: [409, 'Device lacks the required capability'],
  KEY_CONFLICT: [409, 'Idempotency key already used for a different command'],
  RATE_LIMITED: [429, 'Too many hardware requests'],
  UNAVAILABLE: [503, 'Hardware service unavailable'],
} as const

export function failure(code: keyof typeof errors, retryAfter?: number) {
  const [status, error] = errors[code]
  return json({ code, error }, status, retryAfter ? { 'Retry-After': String(retryAfter) } : {})
}

export async function handle(operation: () => Promise<Response>) {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError) return failure('INVALID_INPUT')
    return failure('UNAVAILABLE')
  }
}

// The generated database types predate hardware. Restrict service access to
// owner-filtered queries or the token-scoped RPCs in the hardware migration.
export function hardwareDb(): SupabaseClient {
  return createAdminClient() as unknown as SupabaseClient
}

type Owner = { db: SupabaseClient; userId: string; source: 'app' | 'connected_agent' }

export function withOwner(request: Request, scope: AgentScope, run: (owner: Owner) => Promise<Response>) {
  return handle(async () => {
    if (request.headers.get('authorization')?.startsWith('Bearer sc-')) {
      const auth = await authenticateAgentKey(request, scope)
      if (!auth.ok) return auth.response
      return run({ ...auth.principal, source: 'connected_agent' })
    }
    const session = await authenticateRequest(request)
    if (!session) return failure('UNAUTHORIZED')
    return run({ db: hardwareDb(), userId: session.user.id, source: 'app' })
  })
}

export async function callHardware(
  db: SupabaseClient,
  name: 'hardware_submit' | 'hardware_claim' | 'hardware_poll' | 'hardware_result',
  args: Record<string, unknown>,
  success: (data: Record<string, unknown>) => Response = json,
) {
  const { data, error } = await db.rpc(name, args)
  if (error || !data) return failure('UNAVAILABLE')
  if (data.code) {
    if (data.code === 'RATE_LIMITED' && name === 'hardware_poll') return failure('RATE_LIMITED', 1)
    return failure(data.code)
  }
  return success(data)
}

export function withBoard(request: Request, run: (tokenHash: string) => Promise<Response>) {
  return handle(async () => {
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) return failure('UNAUTHORIZED')
    return run(digest(token))
  })
}
