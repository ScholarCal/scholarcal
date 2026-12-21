import { z } from 'zod'
import { callHardware, hardwareDb, withBoard, type HardwareParams } from '@/lib/hardware/http'

const result = z.object({
  status: z.enum(['done', 'failed']),
  error: z.string().max(1024).optional(),
  state: z.record(z.unknown()).optional(),
}).strict()

export function POST(request: Request, { params }: HardwareParams) {
  return withBoard(request, async p_token => callHardware(hardwareDb(), 'hardware_result', {
    p_token, p_id: z.string().uuid().parse((await params).id), p_result: result.parse(await request.json()),
  }))
}
