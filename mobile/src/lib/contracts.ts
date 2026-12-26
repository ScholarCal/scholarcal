import { turn, type Detail, type Terms } from '../../../src/components/contracts/ContractDetail'

export const CONTRACT_TAP = 'scholarcal:contract-tap'
type Tap = { peer?: string; id: string; revision: number; decision: 'accept' | 'decline' | null; modify?: boolean }
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
let pending: Tap | undefined
export function holdContract(tap: Tap) {
  pending = tap
  window.dispatchEvent(new Event(CONTRACT_TAP))
}
export function takeContract() {
  const tap = pending
  pending = undefined
  return tap
}
export function contractLink(url: string): Tap | null {
  try {
    const target = new URL(url)
    const id = target.pathname.slice(1)
    return target.protocol === 'scholarcal:' && target.host === 'contracts' && uuid.test(id)
      ? { id, revision: 0, decision: null }
      : null
  } catch {
    return null
  }
}
export function contractTap(action: string, data?: Record<string, unknown>): Tap | null {
  const d = (data?.data && typeof data.data === 'object' ? data.data : data) as
    | Record<string, unknown>
    | undefined
  if (
    !d ||
    !['task_contract', 'contract_draft', 'contract_update'].includes(String(d.kind)) ||
    typeof d.contract_id !== 'string' ||
    !uuid.test(d.contract_id)
  )
    return null
  const full = d.kind === 'task_contract' && d.whole_text === '1'
  return {
    id: d.contract_id,
    peer: typeof d.peer_name === 'string' ? d.peer_name.slice(0,60) : undefined,
    revision: Number(d.revision),
    // Even a truncated offer can open the editor. Only the server supplies terms.
    modify: d.kind === 'task_contract' && action === 'CONTRACT_MODIFY',
    decision:
      full && action === 'CONTRACT_ACCEPT'
        ? 'accept'
        : full && action === 'CONTRACT_DECLINE'
        ? 'decline'
        : null,
  }
}
export function immediateAnswer(tap: Tap, c: Detail, user: string) {
  // Recipients still choose Start now or Schedule before the phone signs acceptance.
  // A sender accepting a counter cannot schedule someone else's agent.
  if (tap.decision === 'accept' && user === c.recipient_user_id) return null
  const t = c.versions[c.current_version - 1].terms
  if (
    tap.id !== c.id ||
    tap.revision !== c.revision ||
    turn(c, user) !== 'answer' ||
    t.task.length > 240 ||
    t.deliverable.length > 120 ||
    t.reply ||
    Date.parse(t.expiry) <= Date.now()
  )
    return null
  return tap.decision
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, v]) => JSON.stringify(key) + ':' + canonical(v))
        .join(',') +
      '}'
    )
  return JSON.stringify(value)
}

type Registration = { key_id: string; public_key: string; registration: string }
type Signer = (options: { user: string; message: string }) => Promise<Registration & { signature: string }>
export async function signedAction(
  c: Detail,
  user: string,
  body: Record<string, unknown>,
  sign: Signer,
  register: (key: Registration) => Promise<unknown>
) {
  if (body.action !== 'accept' && body.action !== 'counter' && !body.draft_id) return body
  const current = c.versions[c.current_version - 1]
  const counter = body.action === 'counter'
  const terms = counter ? (body.terms as Terms) : current.terms
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(terms)))
  const hash = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
  if (!counter && hash !== current.terms_hash) throw new Error('The terms changed. Review the latest contract.')
  const message = [
    'SCHOLARCAL-CONTRACT-V1',
    c.contract_request_id,
    c.sender_user_id,
    c.recipient_user_id,
    c.current_version + Number(counter),
    hash,
  ].join('\n')
  const { signature, ...registration } = await sign({ user, message })
  await register(registration)
  return { ...body, owner_proof: { key_id: registration.key_id, signature } }
}
