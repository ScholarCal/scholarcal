import { NextResponse } from 'next/server'
import { noStore } from '../../shared'
import { withSignedDevice } from '../signed'
import { waitingApprovalNote } from '@/lib/approvals/approvalClient'

export const dynamic = 'force-dynamic'

/**
 * DEV-027: one check-in for the companion's messaging. Returns the owner's
 * machines, the messages newly delivered to this machine (to start on at
 * once), and recent messages to and from it (for its window).
 *
 * DEV-039: also which of the owner's approval requests are waiting, so the
 * computer can say so. A machine can read that a request is waiting; it can
 * never answer one (DEV-034).
 */
export async function POST(request: Request) {
  return withSignedDevice(request, async ({ device, registry, messenger, approvals, now }) => {
    const inbox = await messenger.collect(device, now)
    const [devices, recent] = await Promise.all([
      registry.list(device.user_id, now, device.mcp_api_key_id),
      messenger.recent(device, now, { limit: 40 }),
    ])
    // Messaging must keep working when approvals cannot be read.
    const waiting = await approvals.pending(device.user_id, now).catch(() => [])
    return NextResponse.json({ devices, inbox, recent, approvals: waiting.map(waitingApprovalNote) }, { headers: noStore })
  })
}
