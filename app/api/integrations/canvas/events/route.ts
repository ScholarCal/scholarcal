import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { canvasRouteError } from '@/lib/integrations/canvasRouteError'
import { CanvasService } from '@/lib/integrations/canvas'

export const dynamic = 'force-dynamic'

const querySchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'startDate must be YYYY-MM-DD').optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'endDate must be YYYY-MM-DD').optional(),
})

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

  const { searchParams } = new URL(request.url)
  const parsed = querySchema.safeParse({
    startDate: searchParams.get('startDate') || undefined,
    endDate: searchParams.get('endDate') || undefined,
  })

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 }
    )
  }

  try {
    const canvas = await CanvasService(integration.canvas_access_token, `https://${integration.canvas_domain}`)
    const events = await canvas.listEvents(parsed.data.startDate, parsed.data.endDate)
    return NextResponse.json({ events })
  } catch (error) {
    return canvasRouteError(error)
  }
}
