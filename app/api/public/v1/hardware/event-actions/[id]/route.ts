import { z } from 'zod'
import { failure, json, withOwner, type HardwareParams } from '@/lib/hardware/http'

export function DELETE(request: Request, { params }: HardwareParams) {
  return withOwner(request, 'agent:write', async ({ db, userId }) => {
    const id = z.string().uuid().parse((await params).id)
    const { data, error } = await db.from('hardware_event_actions').delete()
      .eq('user_id', userId).eq('id', id).select('id').maybeSingle()
    if (error) return failure('UNAVAILABLE')
    return data ? json({ ok: true }) : failure('NOT_FOUND')
  })
}
