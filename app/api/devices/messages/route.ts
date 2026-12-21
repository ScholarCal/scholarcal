import { NextResponse } from 'next/server'
import { deviceError, noStore } from '../shared'
import { withSignedDevice } from './signed'

export const dynamic = 'force-dynamic'

/** DEV-027: the companion sends a message to another of the owner's machines. */
export async function POST(request: Request) {
  return withSignedDevice(request, async ({ device, body, messenger, now }) => {
    const result = await messenger.send({ userId: device.user_id, device }, {
      to: body.to, body: body.body, messageId: body.message_id, threadId: body.thread_id, runtime: body.runtime, model: body.model,
    }, now)
    if (!result.ok) return deviceError(result)
    return NextResponse.json({ message: result.value.message }, { status: result.value.created ? 201 : 200, headers: noStore })
  })
}
