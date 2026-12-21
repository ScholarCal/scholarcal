import { callHardware, hardwareDb, withBoard } from '@/lib/hardware/http'

export const dynamic = 'force-dynamic'

export function GET(request: Request) {
  return withBoard(request, p_token => callHardware(hardwareDb(), 'hardware_poll', { p_token }))
}
