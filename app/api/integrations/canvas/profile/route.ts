import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { canvasRouteError } from '@/lib/integrations/canvasRouteError'
import { CanvasService } from '@/lib/integrations/canvas'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const { data: integration, error: integrationError } = await supabase
    .from('calendar_integrations')
    .select('canvas_domain, canvas_access_token, status')
    .eq('user_id', user.id)
    .eq('provider', 'canvas')
    .maybeSingle<{ canvas_domain: string | null; canvas_access_token: string | null; status: string | null }>()

  if (integrationError || integration?.status !== 'active' || !integration?.canvas_access_token || !integration?.canvas_domain) {
    return NextResponse.json(
      {
        error: 'Connect or renew Canvas in Settings → Integrations.',
        code: 'CANVAS_RECONNECT_REQUIRED',
        action: 'POST /api/integrations/canvas/token',
      },
      { status: 401 }
    )
  }

  try {
    const canvas = await CanvasService(integration.canvas_access_token, `https://${integration.canvas_domain}`)
    const profile = await canvas.getProfile()
    return NextResponse.json({ profile })
  } catch (error) {
    return canvasRouteError(error)
  }
}
