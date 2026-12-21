import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createMicrosoftBookingAppointment } from '@/lib/integrations/microsoftBookings'
import { ensureFreshToken, getMicrosoftConnection } from '@/lib/integrations/microsoft'

const createBookingSchema = z.object({
  bookingBusinessId: z.string().min(1),
  serviceId: z.string().optional(),
  serviceName: z.string().optional(),
  customerName: z.string().min(1),
  customerEmail: z.string().email(),
  startTime: z.string().datetime(),
  endTime: z.string().datetime(),
  notes: z.string().optional(),
})

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()

  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = createBookingSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const connection = await getMicrosoftConnection(supabase, user.id)
  if (!connection) {
    return NextResponse.json({ error: 'No active Microsoft connection found' }, { status: 404 })
  }

  try {
    const fresh = await ensureFreshToken(supabase, connection)
    const result = await createMicrosoftBookingAppointment(fresh, parsed.data)
    return NextResponse.json({ success: true, appointmentId: result.appointmentId })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    const status = message.includes('PERMISSION_DENIED') ? 403 : 502
    return NextResponse.json({ error: message }, { status })
  }
}
