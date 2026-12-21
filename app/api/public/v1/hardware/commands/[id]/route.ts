import { z } from 'zod'
import { failure, json, withOwner, type HardwareParams } from '@/lib/hardware/http'

export const dynamic = 'force-dynamic'

export function GET(request: Request, { params }: HardwareParams) {
  return withOwner(request, 'agent:read', async ({ db, userId }) => {
    const id = z.string().uuid().parse((await params).id)
    const { data, error } = await db.from('hardware_commands').select('*')
      .eq('user_id', userId).eq('id', id).maybeSingle()
    if (error) return failure('UNAVAILABLE')
    return data ? json({ command: data }) : failure('NOT_FOUND')
  })
}
