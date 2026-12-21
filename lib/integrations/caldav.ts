import { DOMParser } from '@xmldom/xmldom'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { buildContentHash, type ExternalCalendarRecord, type NormalizedEvent } from '@/lib/integrations/types'
import { parseIcsText } from '@/lib/integrations/icalSubscriptions'
import {
  buildSingleEventICal,
  toICalDate,
} from '@/lib/calendar/ical'

const DAV_NS = 'DAV:'
const CALDAV_NS = 'urn:ietf:params:xml:ns:caldav'

export type CalDavConnection = {
  id: string
  userId: string
  serverUrl: string
  username: string
  password: string
  status: 'active' | 'expired' | 'revoked'
  principalUrl: string | null
  calendarHomeUrl: string | null
  displayName: string | null
}

export type CalDavCalendarDiscovery = ExternalCalendarRecord & {
  calendarUrl: string
  syncToken: string | null
  writeable: boolean
}

export type CalDavEventWriteInput = {
  title: string
  startTime: string
  endTime: string
  description?: string | null
  location?: string | null
  allDay?: boolean
  timezone?: string
  recurrenceRule?: string | null
  idempotencyKey?: string
}

export type CalDavWriteResult = {
  externalEventId: string
  webLink: string | null
}

function normalizeUrl(value: string): string {
  const url = new URL(value)
  return url.href
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith('/') ? value : `${value}/`
}

function basicAuth(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
}

function xmlText(node: any): string | null {
  const text = typeof node?.textContent === 'string' ? node.textContent.trim() : ''
  return text.length > 0 ? text : null
}

function localName(node: any): string {
  return String(node?.localName ?? node?.nodeName ?? '').split(':').pop() ?? ''
}

function elementChildren(node: any): any[] {
  return Array.from(node?.childNodes ?? []).filter((child: any) => child?.nodeType === 1)
}

function findFirst(node: any, wantedLocalName: string): any | null {
  if (!node) return null
  if (localName(node) === wantedLocalName) return node
  for (const child of elementChildren(node)) {
    const found = findFirst(child, wantedLocalName)
    if (found) return found
  }
  return null
}

function findAll(node: any, wantedLocalName: string): any[] {
  const matches: any[] = []
  if (!node) return matches
  if (localName(node) === wantedLocalName) matches.push(node)
  for (const child of elementChildren(node)) {
    matches.push(...findAll(child, wantedLocalName))
  }
  return matches
}

function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('CALDAV_XML_PARSE_FAILED')
  }
  return doc as unknown as Document
}

function parseMultistatus(xml: string): any[] {
  const doc = parseXml(xml) as any
  return Array.from(doc.getElementsByTagNameNS(DAV_NS, 'response') as unknown as any[])
}

function responseHref(response: any): string | null {
  const href = findFirst(response, 'href')
  const text = xmlText(href)
  return text ? text : null
}

function responseProp(response: any, local: string): any | null {
  return findFirst(response, local)
}

function resolveHref(baseUrl: string, href: string): string {
  return new URL(href, ensureTrailingSlash(baseUrl)).href
}

function hasPrivilege(node: any, privilegeName: string): boolean {
  return Boolean(findFirst(node, privilegeName))
}

function buildPropfindBody(properties: string[]): string {
  const props = properties.map((prop) => `<D:${prop}/>`).join('')
  return `<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="${DAV_NS}">
  <D:prop>${props}</D:prop>
</D:propfind>`
}

function buildCalendarQueryBody(start: Date, end: Date): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<C:calendar-query xmlns:D="${DAV_NS}" xmlns:C="${CALDAV_NS}">
  <D:prop>
    <D:getetag />
    <C:calendar-data />
  </D:prop>
  <C:filter>
    <C:comp-filter name="VCALENDAR">
      <C:comp-filter name="VEVENT">
        <C:time-range start="${toICalDate(start.toISOString())}" end="${toICalDate(end.toISOString())}" />
      </C:comp-filter>
    </C:comp-filter>
  </C:filter>
</C:calendar-query>`
}

function buildRequestBody(input: CalDavEventWriteInput & { resourceUrl?: string | null }): string {
  const rrule = parseRecurrenceRule(input.recurrenceRule)
  return buildSingleEventICal({
    id: input.resourceUrl ?? input.idempotencyKey ?? crypto.randomUUID(),
    title: input.title,
    description: input.description ?? null,
    location: input.location ?? null,
    start_time: input.startTime,
    end_time: input.endTime,
    all_day: input.allDay ?? false,
    url: null,
    rrule,
  })
}

function parseRecurrenceRule(value?: string | null): string | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as { frequency?: string; interval?: number; endDate?: string }
    const frequency = typeof parsed.frequency === 'string' ? parsed.frequency.toUpperCase() : ''
    if (!frequency) return null
    const parts = [`FREQ=${frequency}`]
    if (typeof parsed.interval === 'number' && Number.isFinite(parsed.interval) && parsed.interval > 1) {
      parts.push(`INTERVAL=${Math.floor(parsed.interval)}`)
    }
    if (typeof parsed.endDate === 'string' && parsed.endDate.trim()) {
      parts.push(`UNTIL=${toICalDate(new Date(parsed.endDate).toISOString())}`)
    }
    return parts.join(';')
  } catch {
    return null
  }
}

function extractCalendarData(response: any): string[] {
  return findAll(response, 'calendar-data')
    .map((node) => xmlText(node))
    .filter((value): value is string => Boolean(value))
}

function extractWriteable(response: any): boolean {
  const privilegeSet = responseProp(response, 'current-user-privilege-set')
  if (!privilegeSet) return true
  return hasPrivilege(privilegeSet, 'write')
    || hasPrivilege(privilegeSet, 'write-content')
    || hasPrivilege(privilegeSet, 'bind')
    || hasPrivilege(privilegeSet, 'all')
}

async function calDavRequest(
  connection: CalDavConnection,
  url: string,
  init: RequestInit & { depth?: string } = {},
): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set('Authorization', basicAuth(connection.username, connection.password))
  headers.set('Accept', 'application/xml, text/xml, text/calendar, */*')
  if (init.depth) headers.set('Depth', init.depth)
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/xml; charset=utf-8')
  }

  const res = await fetch(url, {
    ...init,
    headers,
  })

  if (res.status === 401 || res.status === 403) {
    throw new Error('CALDAV_AUTH_EXPIRED')
  }

  return res
}

export async function getCalDavConnection(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<CalDavConnection | null> {
  const { data, error } = await supabase
    .from('calendar_integrations')
    .select('id, user_id, access_token, status, institution_base_url, user_email, provider_metadata')
    .eq('user_id', userId)
    .eq('provider', 'caldav')
    .in('status', ['active', 'expired'])
    .maybeSingle()

  if (error || !data || !data.user_id || !data.access_token || !data.institution_base_url) {
    return null
  }

  const providerMetadata = data.provider_metadata && typeof data.provider_metadata === 'object'
    ? data.provider_metadata as Record<string, unknown>
    : {}

  return {
    id: data.id,
    userId: data.user_id,
    serverUrl: data.institution_base_url,
    username: data.user_email ?? '',
    password: data.access_token,
    status: data.status as CalDavConnection['status'],
    principalUrl: typeof providerMetadata.principalUrl === 'string' ? providerMetadata.principalUrl : null,
    calendarHomeUrl: typeof providerMetadata.calendarHomeUrl === 'string' ? providerMetadata.calendarHomeUrl : null,
    displayName: typeof providerMetadata.displayName === 'string' ? providerMetadata.displayName : null,
  }
}

export async function ensureFreshToken(
  supabase: SupabaseClient<Database>,
  connection: CalDavConnection,
): Promise<CalDavConnection> {
  if (connection.status !== 'active') {
    const { error } = await supabase
      .from('calendar_integrations')
      .update({ status: 'expired' })
      .eq('id', connection.id)
    if (error) {
      console.warn('[caldav.ensureFreshToken] status update failed', error.message)
    }
    throw new Error('CALDAV_AUTH_EXPIRED')
  }
  return connection
}

async function discoverPrincipalUrls(connection: CalDavConnection): Promise<{ principalUrl: string; calendarHomeUrl: string }> {
  if (connection.principalUrl && connection.calendarHomeUrl) {
    return { principalUrl: connection.principalUrl, calendarHomeUrl: connection.calendarHomeUrl }
  }

  const serverUrl = normalizeUrl(connection.serverUrl)
  const serverRes = await calDavRequest(connection, serverUrl, {
    method: 'PROPFIND',
    depth: '0',
    body: buildPropfindBody(['current-user-principal', 'principal-URL', 'displayname']),
  })
  if (!serverRes.ok) {
    throw new Error(`CALDAV_DISCOVERY_FAILED:${serverRes.status}`)
  }

  const serverXml = await serverRes.text()
  const serverDoc = parseMultistatus(serverXml)
  const serverResponse = serverDoc[0]
  if (!serverResponse) {
    throw new Error('CALDAV_DISCOVERY_EMPTY')
  }

  const principalNode = responseProp(serverResponse, 'current-user-principal') ?? responseProp(serverResponse, 'principal-URL')
  const principalHref = xmlText(findFirst(principalNode, 'href')) ?? responseHref(serverResponse)
  if (!principalHref) {
    throw new Error('CALDAV_PRINCIPAL_NOT_FOUND')
  }

  const principalUrl = resolveHref(serverUrl, principalHref)
  const principalRes = await calDavRequest(connection, principalUrl, {
    method: 'PROPFIND',
    depth: '0',
    body: buildPropfindBody(['calendar-home-set', 'displayname']),
  })
  if (!principalRes.ok) {
    throw new Error(`CALDAV_HOME_DISCOVERY_FAILED:${principalRes.status}`)
  }

  const principalXml = await principalRes.text()
  const principalDoc = parseMultistatus(principalXml)
  const principalResponse = principalDoc[0]
  if (!principalResponse) {
    throw new Error('CALDAV_HOME_DISCOVERY_EMPTY')
  }

  const homeNode = responseProp(principalResponse, 'calendar-home-set')
  const homeHref = xmlText(findFirst(homeNode, 'href')) ?? responseHref(principalResponse)
  if (!homeHref) {
    throw new Error('CALDAV_HOME_NOT_FOUND')
  }

  return {
    principalUrl,
    calendarHomeUrl: resolveHref(serverUrl, homeHref),
  }
}

export async function discoverCalDavCalendars(
  connection: CalDavConnection,
): Promise<{ principalUrl: string; calendarHomeUrl: string; calendars: CalDavCalendarDiscovery[] }> {
  const { principalUrl, calendarHomeUrl } = await discoverPrincipalUrls(connection)
  const homeRes = await calDavRequest(connection, calendarHomeUrl, {
    method: 'PROPFIND',
    depth: '1',
    body: buildPropfindBody([
      'displayname',
      'resourcetype',
      'current-user-privilege-set',
      'sync-token',
      'getctag',
      'calendar-color',
      'calendar-description',
    ]),
  })

  if (!homeRes.ok) {
    throw new Error(`CALDAV_CALENDAR_LIST_FAILED:${homeRes.status}`)
  }

  const xml = await homeRes.text()
  const responses = parseMultistatus(xml)
  const calendars: CalDavCalendarDiscovery[] = []

  for (const response of responses) {
    const href = responseHref(response)
    if (!href) continue

    const resourceType = responseProp(response, 'resourcetype')
    if (!resourceType || !findFirst(resourceType, 'calendar')) continue

    const calendarUrl = resolveHref(calendarHomeUrl, href)
    const name = xmlText(responseProp(response, 'displayname')) ?? new URL(calendarUrl).pathname.split('/').filter(Boolean).pop() ?? 'Calendar'
    const syncToken = xmlText(responseProp(response, 'sync-token'))
    const isWriteable = extractWriteable(response)
    const calendarColor = xmlText(responseProp(response, 'calendar-color'))
    const description = xmlText(responseProp(response, 'calendar-description'))

    calendars.push({
      id: crypto.randomUUID(),
      userId: connection.userId,
      connectionId: connection.id,
      externalId: calendarUrl,
      contextCode: `caldav:${calendarUrl}`,
      name,
      color: calendarColor,
      isPrimary: false,
      isReadOnly: !isWriteable,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      calendarUrl,
      syncToken,
      writeable: isWriteable,
      ...(description ? { description } : {}),
    } as CalDavCalendarDiscovery)
  }

  if (calendars.length > 0) {
    calendars[0] = { ...calendars[0], isPrimary: true }
  }

  return { principalUrl, calendarHomeUrl, calendars }
}

export async function listCalendars(
  connection: CalDavConnection,
): Promise<ExternalCalendarRecord[]> {
  const discovery = await discoverCalDavCalendars(connection)
  return discovery.calendars.map((calendar) => ({
    id: calendar.id,
    userId: calendar.userId,
    connectionId: calendar.connectionId,
    externalId: calendar.externalId,
    contextCode: calendar.contextCode,
    name: calendar.name,
    color: calendar.color,
    isPrimary: calendar.isPrimary,
    isReadOnly: calendar.isReadOnly,
    createdAt: calendar.createdAt,
    updatedAt: calendar.updatedAt,
  }))
}

export async function listEvents(
  connection: CalDavConnection,
  calendarUrls: string[],
  range: { start: Date; end: Date },
): Promise<NormalizedEvent[]> {
  const events: NormalizedEvent[] = []

  for (const calendarUrl of calendarUrls) {
    const reportRes = await calDavRequest(connection, calendarUrl, {
      method: 'REPORT',
      depth: '1',
      body: buildCalendarQueryBody(range.start, range.end),
    })

    if (!reportRes.ok) {
      throw new Error(`CALDAV_EVENTS_FAILED:${reportRes.status}`)
    }

    const xml = await reportRes.text()
    const responses = parseMultistatus(xml)

    for (const response of responses) {
      const href = responseHref(response) ?? calendarUrl
      const calendarData = extractCalendarData(response)
      for (const data of calendarData) {
        const vevents = parseIcsText(data)
        for (const event of vevents) {
          const externalEventId = href || event.uid
          const now = new Date().toISOString()
          const sourceMetadata = {
            href,
            uid: event.uid,
            calendarUrl,
            allDay: event.all_day,
          }
          events.push({
            provider: 'caldav',
            externalCalendarId: calendarUrl,
            externalEventId,
            sourceType: 'event',
            title: event.title,
            description: event.description ?? null,
            location: event.location ?? null,
            startTime: event.start_time,
            endTime: event.end_time,
            allDay: event.all_day,
            timezone: 'UTC',
            status: 'confirmed',
            sourceMetadata,
            contentHash: buildContentHash({
              title: event.title,
              startTime: event.start_time,
              endTime: event.end_time,
              status: 'confirmed',
              sourceMetadata,
            }),
            lastSeenAt: now,
            isStale: false,
            userId: connection.userId,
            createdAt: now,
            updatedAt: now,
          })
        }
      }
    }
  }

  return events
}

export async function queryCalDavFreeBusy(
  connection: CalDavConnection,
  calendarUrls: string[],
  window: { start: Date; end: Date },
): Promise<Array<{ calendarId: string; start: string; end: string }>> {
  const events = await listEvents(connection, calendarUrls, window)
  return events.map((event) => ({
    calendarId: event.externalCalendarId,
    start: event.startTime,
    end: event.endTime,
  }))
}

function safeResourceName(seed: string): string {
  const cleaned = seed
    .trim()
    .replace(/[^\w\s-]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80)
  return cleaned || crypto.randomUUID()
}

export async function writeEventToCalDav(
  connection: CalDavConnection,
  calendarUrl: string,
  input: CalDavEventWriteInput & { resourceUrl?: string | null },
): Promise<CalDavWriteResult> {
  const resourceUrl = input.resourceUrl?.trim()
    ? normalizeUrl(input.resourceUrl.trim())
    : resolveHref(calendarUrl, `${safeResourceName(input.idempotencyKey ?? input.title)}.ics`)
  const body = buildRequestBody(input)
  const res = await calDavRequest(connection, resourceUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
    },
    body,
  })

  if (!res.ok && res.status !== 201 && res.status !== 204) {
    throw new Error(`CALDAV_WRITE_FAILED:${res.status}`)
  }

  return {
    externalEventId: resourceUrl,
    webLink: null,
  }
}

export async function updateEventOnCalDav(
  connection: CalDavConnection,
  calendarUrl: string,
  externalEventId: string,
  input: CalDavEventWriteInput,
): Promise<CalDavWriteResult> {
  return writeEventToCalDav(connection, calendarUrl, { ...input, resourceUrl: externalEventId })
}

export async function deleteEventFromCalDav(
  connection: CalDavConnection,
  externalEventId: string,
): Promise<void> {
  const res = await calDavRequest(connection, externalEventId, {
    method: 'DELETE',
  })
  if (!res.ok && res.status !== 200 && res.status !== 204 && res.status !== 404) {
    throw new Error(`CALDAV_DELETE_FAILED:${res.status}`)
  }
}
