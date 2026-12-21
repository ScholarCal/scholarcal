import { NextResponse } from 'next/server'
import { parseJsonRpc, rpcError, rpcResult } from '@/lib/a2a/jsonrpc'
import { getInboundTask, parseInboundSkillRequest, receiveInboundSkillRequest, resolvePairedRecipient } from '@/lib/a2a/inbound'
import type { A2AMessage } from '@/lib/a2a/scheduleSkill'
import { A2A_AUTH_REQUIRED, A2A_TASK_NOT_FOUND, RPC_INTERNAL_ERROR, RPC_INVALID_PARAMS, RPC_METHOD_NOT_FOUND, RPC_PARSE_ERROR } from '@/lib/a2a/types'
import { authenticateClawRequest, extractClawHeaders } from '@/lib/claw/auth'
import { getRegistryConfig } from '@/lib/claw/registryKeys'
import { getClawServiceDb } from '@/lib/claw/serverDb'

export const dynamic = 'force-dynamic'
const MAX_BODY_BYTES = 64 * 1024

export async function POST(request: Request) {
  let config
  try { config = getRegistryConfig() } catch {
    return NextResponse.json(rpcError(null, A2A_AUTH_REQUIRED, 'Clawdentity is not configured'))
  }
  const db = getClawServiceDb()
  const rawBody = await request.text()
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) {
    return NextResponse.json(rpcError(null, RPC_INVALID_PARAMS, 'Request body is too large'), { status: 413 })
  }
  const url = new URL(request.url)
  const auth = await authenticateClawRequest({
    db,
    registryKeys: [{ kid: config.kid, x: config.jwk.x }],
    method: request.method,
    pathWithQuery: `${url.pathname}${url.search}`,
    headers: extractClawHeaders(request.headers),
    rawBody,
  })
  if (!auth.ok) return NextResponse.json(rpcError(null, A2A_AUTH_REQUIRED, auth.error), { status: auth.status })

  let body: unknown
  try { body = JSON.parse(rawBody) } catch { return NextResponse.json(rpcError(null, RPC_PARSE_ERROR, 'Invalid JSON')) }
  const parsed = parseJsonRpc(body)
  if (!parsed.ok) return NextResponse.json(parsed.error)
  const { method, params } = parsed.request
  const id = parsed.request.id ?? null
  const toAgentDid = (params as { toAgentDid?: unknown } | undefined)?.toAgentDid
  if (typeof toAgentDid !== 'string') return NextResponse.json(rpcError(id, RPC_INVALID_PARAMS, 'params.toAgentDid is required'))
  const recipient = await resolvePairedRecipient(db, toAgentDid, auth.claims.sub)
  if (!recipient) return NextResponse.json(rpcError(id, A2A_AUTH_REQUIRED, 'Authenticated agent is not paired with the recipient'), { status: 403 })

  try {
    if (method === 'message/send') {
      const message = (params as { message?: A2AMessage }).message
      if (!message?.messageId) return NextResponse.json(rpcError(id, RPC_INVALID_PARAMS, 'params.message.messageId is required'))
      const skillRequest = parseInboundSkillRequest(message)
      if (!skillRequest) return NextResponse.json(rpcError(id, RPC_INVALID_PARAMS, 'Invalid or unsupported A2A skill payload'))
      return NextResponse.json(rpcResult(id, await receiveInboundSkillRequest({
        db,
        recipient,
        messageId: message.messageId,
        request: skillRequest,
      })))
    }
    if (method === 'tasks/get') {
      const taskId = (params as { id?: unknown }).id
      if (typeof taskId !== 'string') return NextResponse.json(rpcError(id, RPC_INVALID_PARAMS, 'params.id is required'))
      const task = await getInboundTask({ db, recipient, taskId })
      return NextResponse.json(task ? rpcResult(id, task) : rpcError(id, A2A_TASK_NOT_FOUND, 'Task not found'))
    }
    return NextResponse.json(rpcError(id, RPC_METHOD_NOT_FOUND, `Method not supported: ${method}`))
  } catch (error) {
    console.error('[a2a] paired request failed', {
      method,
      peerDid: auth.claims.sub,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return NextResponse.json(rpcError(id, RPC_INTERNAL_ERROR, 'A2A request failed'))
  }
}
