import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { callHardware, capabilities, digest, handle, hardwareDb, json } from '@/lib/hardware/http'

const claim = z.object({
  pairing_code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/),
  hardware_id: z.string().trim().min(1).max(128),
  firmware: z.string().trim().min(1).max(128),
  capabilities,
})

export function POST(request: Request) {
  return handle(async () => {
    const input = claim.safeParse(await request.json().catch(() => null)).data
    const token = randomBytes(32).toString('hex')
    // Prefer the edge-provided address. Invalid payloads count as failures too.
    const ip = request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim()
      || request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown'
    return callHardware(hardwareDb(), 'hardware_claim', {
      p_ip: digest(ip), p_code: input ? digest(input.pairing_code) : null, p_token: digest(token),
      p_hardware_id: input?.hardware_id ?? null, p_firmware: input?.firmware ?? null,
      p_capabilities: input?.capabilities ?? [],
    }, data => json({ device_id: data.device_id, device_token: token }))
  })
}
