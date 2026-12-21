import { NextResponse } from 'next/server'
import { deviceError, noStore } from '../../shared'
import { withSignedDevice } from '../signed'

export const dynamic = 'force-dynamic'

/** DEV-029: the machine a message was sent to reports what its agent answered. */
export async function POST(request: Request) {
  return withSignedDevice(request, async ({ device, body, messenger, now }) => {
    const result = await messenger.answer(device, String(body.id ?? ''), { reply: body.reply, failed: body.failed }, now)
    return result.ok ? NextResponse.json({ message: result.value }, { headers: noStore }) : deviceError(result)
  })
}
