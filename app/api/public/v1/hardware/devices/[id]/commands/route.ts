import { submit } from '@/lib/hardware/actions'
import type { HardwareParams } from '@/lib/hardware/http'

export function POST(request: Request, context: HardwareParams) {
  return submit(request, context)
}
