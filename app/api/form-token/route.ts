import { trapConfig } from '@/lib/honeyTraps/server'
import { mintHoneyTrapToken } from '@/lib/honeyTraps/sdk'

export const dynamic = 'force-dynamic'

export function GET() {
  const config = trapConfig()
  const headers = { 'Cache-Control': 'private, no-store' }
  if (!config) return new Response(null, { status: 404, headers })
  return Response.json({ token: mintHoneyTrapToken(config.site, config.secret) }, { headers })
}
