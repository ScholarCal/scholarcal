import { buildContentHash, type MicrosoftConnection, type NormalizedEvent } from '@/lib/integrations/types'
import { normalizeTimezone } from '@/lib/utils/timezone'

const GRAPH = 'https://graph.microsoft.com/v1.0'

type BookingBusiness = {
  id: string
  displayName?: string
}

type BookingCustomer = {
  displayName?: string
  emailAddress?: string
}

type BookingService = {
  id?: string
  displayName?: string
}

type BookingAppointment = {
  id: string
  serviceName?: string
  serviceId?: string
  customerName?: string
  customerEmailAddress?: string
  customers?: BookingCustomer[]
  serviceLocation?: { displayName?: string }
  startDateTime?: { dateTime?: string; timeZone?: string }
  endDateTime?: { dateTime?: string; timeZone?: string }
  serviceNotes?: string
  customerNotes?: string
  additionalInformation?: string
  lastUpdatedDateTime?: string
  isLocationOnline?: boolean
  service?: BookingService
}

async function graphFetch(accessToken: string, path: string): Promise<Response> {
  const url = path.startsWith('https://') ? path : `${GRAPH}${path}`
  return fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Prefer: 'outlook.timezone="UTC", odata.maxpagesize=50',
    },
  })
}

function ensureUtcSuffix(dt: string): string {
  return /[Zz]$/.test(dt) || /[+-]\d{2}:\d{2}$/.test(dt) ? dt : `${dt}Z`
}

function appointmentTitle(a: BookingAppointment): string {
  const service = a.serviceName || a.service?.displayName
  const customer = a.customerName || a.customers?.[0]?.displayName
  if (service && customer) return `${service} — ${customer}`
  return service || customer || 'Microsoft Booking'
}

function appointmentDescription(a: BookingAppointment): string | null {
  return a.serviceNotes || a.customerNotes || a.additionalInformation || null
}

export async function listMicrosoftBookingsEvents(
  connection: MicrosoftConnection,
  window: { start: Date; end: Date }
): Promise<{ events: NormalizedEvent[]; errors: string[] }> {
  const errors: string[] = []
  const events: NormalizedEvent[] = []

  const businessesRes = await graphFetch(connection.accessToken, '/solutions/bookingBusinesses?$select=id,displayName')

  // Consumer Microsoft accounts and tenants without Bookings commonly return
  // 400/403/404 here. Bookings is optional and must not degrade calendar sync.
  if ([400, 403, 404].includes(businessesRes.status)) {
    return { events, errors }
  }
  if (!businessesRes.ok) {
    errors.push(`Bookings businesses fetch failed (${businessesRes.status})`)
    return { events, errors }
  }

  const businessesBody = await businessesRes.json() as { value?: BookingBusiness[] }
  const businesses = businessesBody.value ?? []

  for (const biz of businesses) {
    const startIso = window.start.toISOString()
    const endIso = window.end.toISOString()

    const apptRes = await graphFetch(
      connection.accessToken,
      `/solutions/bookingBusinesses/${encodeURIComponent(biz.id)}/appointments?$filter=start/dateTime ge '${startIso}' and end/dateTime le '${endIso}'`
    )

    if (!apptRes.ok) {
      errors.push(`Bookings appointments fetch failed for ${biz.id.slice(0, 8)}… (${apptRes.status})`)
      continue
    }

    const apptBody = await apptRes.json() as { value?: BookingAppointment[] }
    const appointments = apptBody.value ?? []
    const nowIso = new Date().toISOString()

    for (const appt of appointments) {
      const rawStart = appt.startDateTime?.dateTime
      const rawEnd = appt.endDateTime?.dateTime
      if (!rawStart || !rawEnd) continue

      const startTime = ensureUtcSuffix(rawStart)
      const endTime = ensureUtcSuffix(rawEnd)
      const timezone = normalizeTimezone(appt.startDateTime?.timeZone)
      const title = appointmentTitle(appt)
      const description = appointmentDescription(appt)
      const location = appt.serviceLocation?.displayName ?? (appt.isLocationOnline ? 'Online booking' : null)

      const sourceMetadata: Record<string, unknown> = {
        bookingBusinessId: biz.id,
        bookingBusinessName: biz.displayName ?? null,
        bookingAppointmentId: appt.id,
        customerEmail: appt.customerEmailAddress || appt.customers?.[0]?.emailAddress || null,
        serviceId: appt.serviceId || appt.service?.id || null,
        serviceName: appt.serviceName || appt.service?.displayName || null,
        isLocationOnline: appt.isLocationOnline ?? false,
        lastUpdatedDateTime: appt.lastUpdatedDateTime ?? null,
        sourceType: 'booking',
      }

      events.push({
        provider: 'microsoft',
        externalCalendarId: `bookings:${biz.id}`,
        externalEventId: appt.id,
        sourceType: 'event',
        title,
        description,
        location,
        startTime,
        endTime,
        allDay: false,
        timezone,
        status: 'confirmed',
        sourceMetadata,
        contentHash: buildContentHash({ title, startTime, endTime, status: 'confirmed', sourceMetadata }),
        lastSeenAt: nowIso,
        isStale: false,
        userId: connection.userId,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
    }
  }

  return { events, errors }
}

export async function createMicrosoftBookingAppointment(
  connection: MicrosoftConnection,
  input: {
    bookingBusinessId: string
    serviceId?: string
    serviceName?: string
    customerName: string
    customerEmail: string
    startTime: string
    endTime: string
    notes?: string
  }
): Promise<{ appointmentId: string }> {
  const body = {
    serviceId: input.serviceId,
    serviceName: input.serviceName,
    customerName: input.customerName,
    customerEmailAddress: input.customerEmail,
    startDateTime: {
      dateTime: input.startTime,
      timeZone: 'UTC',
    },
    endDateTime: {
      dateTime: input.endTime,
      timeZone: 'UTC',
    },
    serviceNotes: input.notes ?? '',
    customers: [
      {
        displayName: input.customerName,
        emailAddress: input.customerEmail,
      },
    ],
  }

  const res = await fetch(
    `${GRAPH}/solutions/bookingBusinesses/${encodeURIComponent(input.bookingBusinessId)}/appointments`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${connection.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  )

  if (res.status === 401) throw new Error('MICROSOFT_AUTH_EXPIRED')
  if (res.status === 403) throw new Error('MICROSOFT_BOOKINGS_PERMISSION_DENIED')
  if (!res.ok) throw new Error(`MICROSOFT_BOOKINGS_CREATE_FAILED:${res.status}`)

  const data = await res.json() as { id: string }
  return { appointmentId: data.id }
}
