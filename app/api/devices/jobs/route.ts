import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { MESSAGE_BODY_MAX } from '@/lib/devices/messages'
import { createDeviceMessenger } from '@/lib/devices/supabaseDeviceStores'
import { createNoteSchema } from '@/lib/notes/schema'
import { createCanonicalNote } from '@/lib/notes/service'
import { deviceError, noStore } from '../shared'

export const dynamic = 'force-dynamic'
const input = z.object({
  note: z.string().trim().min(1).max(MESSAGE_BODY_MAX),
  jobId: z.string().uuid().optional(),
  mutationId: z.string().uuid(),
}).strict()

const unavailable = () => NextResponse.json({ error: 'Could not reach your agent jobs. Try again.' }, { status: 503, headers: noStore })

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const db = createAdminClient() as any
    const { data, error } = await db.from('device_messages')
      .select('id,created_at,status,expires_at,runtime,to_device_id')
      .eq('user_id', auth.user.id).order('created_at', { ascending: false }).limit(50)
    if (error) return unavailable()
    const machines = await db.from('agent_devices').select('id,name').eq('user_id', auth.user.id)
    if (machines.error) return unavailable()
    const names = new Map(machines.data.map((d: { id: string; name: string }) => [d.id, d.name]))
    const jobs = data.map(({ id, created_at, status, expires_at, runtime, to_device_id }: Record<string, string>) => ({
      id, created_at, runtime, name: names.get(to_device_id) ?? 'Removed machine',
      status: ['queued', 'delivered'].includes(status) && Date.parse(expires_at) <= Date.now() ? 'expired' : status,
    }))
    return NextResponse.json({ jobs }, { headers: noStore })
  } catch { return unavailable() }
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = input.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Check the job and enter up to 8,000 characters.' }, { status: 400 })
  const { jobId, mutationId, note } = parsed.data
  const userId = auth.user.id
  try {
    let metadata: Record<string, string> = { kind: 'agent_note' }
    if (jobId) {
      const messenger = createDeviceMessenger(createAdminClient() as any)
      const now = new Date()
      const job = await messenger.get(userId, jobId, now)
      if (!job.ok) return deviceError(job)
      metadata = { kind: 'agent_job_note', job_id: jobId, thread_id: job.value.thread_id, device_id: job.value.to.device_id }
    }
    const { idempotent } = await createCanonicalNote({
      db: auth.supabase, userId,
      input: createNoteSchema.parse({
        title: 'Note for agents', client_mutation_id: mutationId, source_metadata: metadata,
        content_json: { type: 'doc', content: note.split(/\r?\n/).map(text => ({
          type: 'paragraph', content: text ? [{ type: 'text', text }] : [],
        })) },
      }),
    })
    return NextResponse.json({ saved: true }, { status: idempotent ? 200 : 201, headers: noStore })
  } catch { return unavailable() }
}
