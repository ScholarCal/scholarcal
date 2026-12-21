import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { POST as schedule } from '@/app/api/assistant/schedule/route'

const key = z.object({ calendar: z.string().uuid(), run: z.string().uuid() })
export async function POST(request: Request) {
  const input = key.extend({ message: z.string().min(1).max(8000) }).safeParse(await request.json())
  if (!input.success || input.data.calendar !== process.env.ASSISTANT_SIMULATION_CALENDAR)
    return Response.json({}, { status: 403 })
  return schedule(new Request(request.url, {
    method: 'POST',
    headers: { authorization: request.headers.get('authorization') ?? '', 'x-simulation-calendar': input.data.calendar },
    body: JSON.stringify({ message: input.data.message, history: [], session_id: input.data.run }),
  }))
}

// Also available after a lost POST response. Never reconcile by title or date.
export async function GET(request: Request) {
  const input = key.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!input.success || input.data.calendar !== process.env.ASSISTANT_SIMULATION_CALENDAR)
    return Response.json({}, { status: 403 })
  const auth = await authenticateRequest(request, { apiKeyScope: 'agent:read' })
  if (auth?.authMode !== 'api_key') return Response.json({}, { status: 401 })
  const { data, error } = await auth.supabase.from('user_events').select('id')
    .eq('user_id', auth.user.id).eq('shared_calendar_id', input.data.calendar)
    .eq('description', 'simulation:' + input.data.run).neq('status', 'canceled')
  if (error) return Response.json({}, { status: 500 })
  return Response.json({ ids: data.map((row: { id: string }) => row.id) }, { headers: { 'Cache-Control': 'no-store' } })
}
