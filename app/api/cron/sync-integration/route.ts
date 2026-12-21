import { calendarIntegrations } from '@/lib/integrations/calendarIntegrationTable'
import { authorized } from '@/lib/integrations/syncCronAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { runCanvasSync } from '@/lib/integrations/syncWorker'
import { runGoogleSync } from '@/lib/integrations/googleSyncWorker'
import { runMicrosoftSync } from '@/lib/integrations/microsoftSyncWorker'

export const maxDuration = 60
const workers = { canvas: runCanvasSync, google: runGoogleSync, microsoft: runMicrosoftSync }

export async function POST(request: Request) {
  if (!authorized(request)) return new Response(null, { status: 401 })
  const body = await request.json().catch(() => null)
  if (typeof body?.integrationId !== 'string') return new Response(null, { status: 400 })

  const db = createAdminClient()
  const { data, error } = await calendarIntegrations(db)
    .select('user_id,provider')
    .eq('id', body.integrationId)
    .eq('status', 'active')
    .maybeSingle()
  if (error) return new Response(null, { status: 500 })
  if (!data?.user_id || !Object.hasOwn(workers, data.provider)) return new Response(null, { status: 204 })

  const worker = workers[data.provider as keyof typeof workers]
  const { status } = await worker(db, data.user_id)
  return Response.json({ status }, { status: status === 'failed' ? 500 : status === 'partial' ? 207 : 200 })
}
