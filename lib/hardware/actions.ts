import { z } from 'zod'
import { callHardware, failure, withOwner, type HardwareParams } from './http'

const integer = (min: number, max: number) => z.number().int().min(min).max(max)
const actions = new Map<string, z.ZodType>([
  ['light.set', z.object({
    on: z.boolean(), brightness: integer(0, 255).optional(), color: z.string().regex(/^#[a-f0-9]{6}$/i).optional(),
  }).strict()],
  ['light.blink', z.object({ times: integer(1, 20), interval_ms: integer(100, 2000) }).strict()],
  ['speaker.tone', z.object({ freq_hz: integer(50, 8000), duration_ms: integer(20, 5000) }).strict()],
  ['speaker.chime', z.object({ pattern: z.enum(['reminder', 'success', 'alert']) }).strict()],
])

const actionBody = z.object({ action: z.string(), params: z.unknown() })
const command = z.object({
  idempotency_key: z.string().trim().min(1).max(200).refine(key => !key.startsWith('calendar:')),
  run_at: z.string().datetime({ offset: true }).optional(),
})
const binding = z.object({
  device_id: z.string().uuid(), event_id: z.string().uuid(), offset_minutes: integer(-1440, 1440).default(0),
})

export function submit(request: Request, device?: HardwareParams) {
  return withOwner(request, 'agent:write', async ({ db, source, userId }) => {
    const raw = await request.json()
    const { action, params } = actionBody.parse(raw)
    const schema = actions.get(action)
    if (!schema) return failure('UNSUPPORTED_ACTION')
    const input = {
      p_user_id: userId, p_action: action, p_params: schema.parse(params),
    }
    if (device) {
      const { run_at, idempotency_key } = command.parse(raw)
      return callHardware(db, 'hardware_submit', {
        ...input, p_device_id: z.string().uuid().parse((await device.params).id),
        p_source: source, p_key: idempotency_key, p_run_at: run_at ?? null, p_event_id: null, p_offset: 0,
      })
    }
    const { device_id, event_id, offset_minutes } = binding.parse(raw)
    return callHardware(db, 'hardware_submit', {
      ...input, p_device_id: device_id, p_source: 'calendar', p_key: null, p_run_at: null,
      p_event_id: event_id, p_offset: offset_minutes,
    })
  })
}
