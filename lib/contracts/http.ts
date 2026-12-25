import { signedRequestParts, DEVICE_AUTH_SCHEME } from '@/lib/devices/registry'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { requireScope, validateApiKeyFromHeader } from '@/lib/auth/apiKey'
import { createAdminClient } from '@/lib/supabase/admin'
import { createDeviceRegistry } from '@/lib/devices/supabaseDeviceStores'
import { cleanConversationLabel } from '@/lib/devices/presence'
import { verifyBytes } from '@/lib/claw/keys'
import { duration, scheduleRequest, suggestSchedule, type ScheduleOptions } from './schedule'
import { requestStep } from './steps'
import { createApprovalDesk } from '@/lib/approvals/supabaseApprovalStores'
import { ContractError, canonical, machineView, normalize, signingBytes, termsHash } from './terms'
import { ownerSignature, type OwnerProof, type SigningKey } from './signing'
import {
  answer,
  cancel,
  confirm,
  draft,
  publish,
  report,
  scope,
  send,
  states,
  transition,
  uuid,
  type Snapshot,
} from './state'

type Route = 'scheduleOptions' | 'schedule' | 'list' | 'get' | 'record' | 'send' | 'scope' | 'answer' | 'cancel' | 'confirm' | 'report'
type Context = { params: Promise<{ id?: string }> }
type Rpc = (
  name: string,
  args: Record<string, unknown>
) => PromiseLike<{ data: unknown; error: { message: string } | null }>
const errors: Record<string, number> = {
  NOT_FOUND: 404,
  INVALID_TRANSITION: 409,
  STALE_CONTRACT: 409,
  RATE_LIMIT: 429,
  INVALID_SCHEDULE: 400,
  SCHEDULE_CONFLICT: 409,
  RECIPIENT_ONLY: 403,
  CONTRACT_NOT_DUE: 409,
  INVALID_SIGNATURE: 403,
  DEVICE_REQUIRED: 403,
  CONSENT_REQUIRED: 403,
  LIMIT_REQUIRED: 400,
  INVALID_REQUEST: 400,
  INVALID_EXPIRY: 400,
}
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } })

// Routes select auth at registration. No parameter can switch an app action
// into a key-authenticated action, or supply the acting owner to an RPC.
export function route(action: Route, api = false) {
  return async (request: Request, context?: Context) => {
    try {
      const db = createAdminClient()
      const params = new URL(request.url).searchParams
      const claim = api && action === 'get' && params.get('claim') === 'true'
      if (params.has('claim') && !claim) throw new ContractError('INVALID_REQUEST')
      const read = !claim && ['list', 'get', 'record'].includes(action)
      const auth = api ? await validateApiKeyFromHeader(db, request.headers.get('authorization') ?? '') : null
      const session = api ? null : await authenticateRequest(request)
      if (api ? !auth : !session || session.authMode === 'api_key') throw new ContractError('UNAUTHORIZED', 401)
      if (
        api &&
        (!['list', 'get', 'send', 'report'].includes(action) ||
          !requireScope(auth!.scopes, read ? 'agent:read' : 'agent:write'))
      )
        throw new ContractError('INSUFFICIENT_SCOPE', 403)
      const user = api ? auth!.userId : session!.user.id
      const registry = createDeviceRegistry(db as any)
      const device = auth ? await registry.deviceForKey(user, auth.keyId) : null
      if (api && !device) throw new ContractError('DEVICE_REQUIRED', 403)
      const rawBody = action === 'report' ? await request.text() : ''
      if (api && device && action !== 'send') {
        const signed = signedRequestParts(request, rawBody)
        signed.headers.authorization = DEVICE_AUTH_SCHEME + ' ' + device.id
        const proof = await registry.authenticate(signed, new Date())
        if (
          !proof.ok ||
          proof.value.user_id !== user ||
          proof.value.id !== device.id ||
          proof.value.mcp_api_key_id !== auth!.keyId
        )
          throw new ContractError('INVALID_SIGNATURE', 403)
      }
      const rpc = async <T>(name: string, params: Record<string, unknown>): Promise<T> => {
        const { data, error } = await (db.rpc as unknown as Rpc)(name, { ...params, p_user: user })
        if (error) {
          if (Object.hasOwn(errors, error.message))
            throw new ContractError(error.message, errors[error.message])
          throw new Error('Contract store unavailable')
        }
        return data as T
      }
      const result = (value: unknown) => json(api ? machineView(value) : value)
      const id = ['list', 'send', 'scope'].includes(action)
        ? undefined
        : uuid.parse((await context?.params)?.id)
      if (action === 'scheduleOptions') {
        const minutes = params.has('duration_minutes') ? duration.parse(Number(params.get('duration_minutes'))) : undefined
        const options = await rpc<ScheduleOptions>('contract_schedule_options', { p_id: id })
        return result(suggestSchedule(options, minutes))
      }
      if (action === 'schedule') {
        const input = scheduleRequest.parse(await request.json().catch(() => null))
        return result(await rpc('contract_schedule', {
          p_cmd: { id, revision: input.revision, request_id: input.contract_request_id, kind: 'schedule' },
          p_schedule: input.schedule,
        }))
      }
      if (read) {
        if (action === 'list')
          return result(
            await rpc('contract_read', {
              p_role: z
                .enum(['sent', 'received'])
                .nullable()
                .parse(params.get('role') || null),
              p_state: states.nullable().parse(params.get('state') || null),
            })
          )
        const contract = await rpc<Snapshot>('contract_read', { p_id: id })
        if (action === 'record') {
          const { sender_user_id, recipient_user_id, contract_request_id, signatures } = contract
          return json({
            id,
            sender_user_id,
            recipient_user_id,
            contract_request_id,
            signatures,
            versions: contract.versions.map((v) => ({ ...v, canonical_terms: canonical(v.terms) })),
          })
        }
        if (!api && ['offered', 'countered'].includes(contract.state)) {
          const devices = await registry.list(contract.recipient_user_id, new Date())
          return result({ ...contract, recipient_has_machine: devices.length > 0 })
        }
        return result(contract)
      }
      const raw = claim
        ? {
            contract_request_id: params.get('contract_request_id'),
            revision: z.coerce.number().int().positive().parse(params.get('revision')),
          }
        : action === 'report'
        ? await new Response(rawBody).json().catch(() => null)
        : await request.json().catch(() => null)
      if (action === 'scope') {
        const input = scope.parse(raw)
        return json(
          await rpc('contract_scope', {
            p_pair: input.pair_id,
            p_granted: input.granted,
            p_request: input.contract_request_id,
          })
        )
      }
      const requestId = uuid.parse(raw?.contract_request_id)
      const replay = await rpc<Snapshot | null>('contract_read', { p_request: requestId })
      if (replay) {
        const event = replay.events.find((e) => e.actor_user_id === user && e.request_id === requestId)
        const kind = claim
          ? 'claim'
          : action === 'send'
          ? api
            ? 'draft'
            : 'offer'
          : action === 'report'
          ? raw.kind
          : action === 'answer'
          ? raw.action
          : action === 'confirm' && raw.decision === 'not_what_i_asked'
          ? 'question'
          : action
        if (event?.kind !== kind || ((id ?? raw.draft_id) && (id ?? raw.draft_id) !== replay.id))
          throw new ContractError('STALE_CONTRACT', 409)
        return result({ id: replay.id, revision: replay.revision, state: replay.state, replayed: true })
      }
      const sign = async (bytes: Uint8Array, proof?: OwnerProof) =>
        ownerSignature(
          bytes,
          await rpc<SigningKey | null>('contract_signing_key', { p_key: proof?.key_id ?? null }),
          proof
        )
      const write = async (cmd: Record<string, unknown>) =>
        result(
          await rpc('contract_write', {
            p_cmd: {
              ...cmd,
              request_id: requestId,
              device_id: device?.id,
              key_id: auth?.keyId,
              conversation_label: device
                ? cleanConversationLabel(request.headers.get('x-scholarcal-conversation'))
                : null,
            },
          })
        )
      if (claim) {
        const c = await rpc<Snapshot>('contract_read', { p_id: id })
        if (c.recipient_user_id !== user) throw new ContractError('RECIPIENT_ONLY', 403)
        if (c.revision !== raw.revision || !['accepted', 'in_progress'].includes(c.state))
          throw new ContractError('STALE_CONTRACT', 409)
        // Quick feedback only. The database rechecks against the locked live event.
        if (c.state === 'accepted' && (c.dispatch_held || (c.scheduled_for && Date.parse(c.scheduled_for) > Date.now())
          || (c.deadline_at && Date.parse(c.deadline_at) <= Date.now())))
          throw new ContractError('CONTRACT_NOT_DUE', 409)
        return await write({
          kind: 'claim',
          id,
          revision: c.revision,
          state: 'in_progress',
          terms_hash: c.versions[c.current_version - 1].terms_hash,
        })
      }
      if (action === 'send' && (api || !raw.draft_id)) {
        const input = api ? draft.parse(raw) : send.parse(raw)
        const terms = normalize(input.terms, Date.now())
        const hash = termsHash(terms)
        const bytes = signingBytes(requestId, user, input.recipient_user_id, 1, hash)
        const common = {
          recipient_user_id: input.recipient_user_id,
          terms,
          terms_hash: hash,
          body: terms.reply,
        }
        if ('device_signature' in input) {
          if (!device || !verifyBytes(bytes, input.device_signature, device.public_key))
            throw new ContractError('INVALID_SIGNATURE', 403)
          return await write({
            ...common,
            kind: 'draft',
            proof: {
              kind: 'device',
              key_id: device.id,
              public_key: device.public_key,
              signature: input.device_signature,
            },
          })
        }
        return await write({ ...common, kind: 'offer', proof: await sign(bytes, input.owner_proof) })
      }
      if (action === 'report' && raw.step !== undefined) {
        const snapshot = await rpc<Snapshot>('contract_read', { p_id: id })
        const outcome = await requestStep(raw, snapshot, user, device, createApprovalDesk(db as any))
        if (outcome.approval) return result(outcome.approval)
        delete raw.step // continue through the ordinary audited question path
      }
      const cmd =
        action === 'answer'
          ? answer.parse(raw)
          : action === 'cancel'
          ? cancel.parse(raw)
          : action === 'confirm'
          ? confirm.parse(raw)
          : action === 'report'
          ? report.parse(raw)
          : publish.parse(raw)
      const contract = await rpc<Snapshot>('contract_read', { p_id: 'draft_id' in cmd ? cmd.draft_id : id })
      const change = transition(contract, user, cmd, Date.now())
      const proof = ['offer', 'counter', 'accept'].includes(change.kind)
        ? await sign(
            signingBytes(
              contract.contract_request_id,
              contract.sender_user_id,
              contract.recipient_user_id,
              change.version,
              change.terms_hash
            ),
            'owner_proof' in cmd ? cmd.owner_proof : undefined
          )
        : undefined
      const command = { ...change, id: contract.id, revision: cmd.revision, proof }
      if ('schedule' in cmd && cmd.schedule) {
        if (contract.recipient_user_id !== user) throw new ContractError('RECIPIENT_ONLY', 403)
        return result(await rpc('contract_schedule', {
          p_cmd: { ...command, request_id: requestId },
          p_schedule: cmd.schedule,
        }))
      }
      return await write(command)
    } catch (e) {
      if (e instanceof z.ZodError) return json({ code: 'INVALID_REQUEST' }, 400)
      if (e instanceof ContractError) return json({ code: e.code, error: e.code }, e.status)
      return json({ code: 'CONTRACTS_UNAVAILABLE' }, 503)
    }
  }
}
