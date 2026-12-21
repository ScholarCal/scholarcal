import { randomInt } from 'node:crypto'
import { z } from 'zod'
import { capabilities, digest, failure, json, withOwner } from '@/lib/hardware/http'

export const dynamic = 'force-dynamic'

const columns = 'id,name,kind,capabilities,hardware_id,firmware,last_seen_at,last_state'
const registration = z.object({ name: z.string().trim().min(1).max(100), capabilities })

export function GET(request: Request) {
  return withOwner(request, 'agent:read', async ({ db, userId }) => {
    const { data, error } = await db.from('hardware_devices').select(columns)
      .eq('user_id', userId).is('revoked_at', null).order('name')
    if (error) return failure('UNAVAILABLE')
    const cutoff = Date.now() - 60_000
    return json({ devices: data.map(device => ({
      ...device, online: !!device.last_seen_at && Date.parse(device.last_seen_at) >= cutoff,
    })) })
  })
}

export function POST(request: Request) {
  return withOwner(request, 'agent:write', async ({ db, userId }) => {
    const input = registration.parse(await request.json())
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    const code = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('')
    const { data, error } = await db.from('hardware_devices').insert({
      ...input, user_id: userId, pairing_code_hash: digest(code),
      pairing_expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    }).select(columns).single()
    if (error) return failure('UNAVAILABLE')
    return json({ device: data, pairing_code: code }, 201)
  })
}
