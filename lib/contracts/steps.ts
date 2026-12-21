import { z } from 'zod'
import type { ApprovalDesk } from '@/lib/approvals/approvals'
import type { DeviceRecord } from '@/lib/devices/types'
import { ContractError, text } from './terms'
import { uuid, type Snapshot } from './state'

const step = z
  .object({
    kind: z.literal('question'),
    step: z.enum(['spend', 'send_mail', 'delete', 'out_of_scope']),
    body: text(4000),
    revision: z.number().int().positive(),
    contract_request_id: uuid,
  })
  .strict()
const actions = { spend: 'Spend money', send_mail: 'Send mail', delete: 'Delete data' }

// A step only asks. No permission can be derived from a peer reply, an
// earlier contract acceptance, or a request made for different details.
export async function requestStep(
  raw: unknown,
  c: Snapshot,
  user: string,
  device: DeviceRecord | null,
  desk: Pick<ApprovalDesk, 'request'>
) {
  const input = step.parse(raw)
  if (
    user !== c.recipient_user_id ||
    !device ||
    device.user_id !== user ||
    c.claimed_by_device_id !== device.id
  )
    throw new ContractError('DEVICE_REQUIRED', 403)
  if (c.revision !== input.revision || c.state !== 'in_progress')
    throw new ContractError('STALE_CONTRACT', 409)
  const { step: operation, ...question } = input
  if (operation === 'out_of_scope') return { question }
  const result = await desk.request(
    { userId: user, device },
    {
      action: actions[operation] + ' for contract ' + c.id + ' (revision ' + c.revision + ')',
      detail: input.body,
      requestId: input.contract_request_id,
    },
    new Date()
  )
  if (!result.ok) throw new ContractError(result.error, result.status)
  const { id, status } = result.value.approval
  return { approval: { approval_id: id, status, allowed: status === 'approved' } }
}
