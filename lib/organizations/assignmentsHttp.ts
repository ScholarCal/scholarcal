/**
 * HTTP handlers shared by the session routes (/api/events/[id]/assignments,
 * /api/events/[id]/work, /api/assignments) and the agent routes under
 * /api/public/v1. The caller authenticates first and passes a service-role
 * client plus its own user id; every query below filters by that id.
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { AssignmentError, type OrgDb } from './assignmentsAccess'
import {
  ASSIGNEE_SETTABLE_STATUSES,
  ASSIGNMENT_ROLES,
  EventAssignmentService,
  MAX_INSTRUCTIONS,
} from './assignments'
import { EventWorkService, MAX_JOB_REF, MAX_WORK_LINKS, MAX_WORK_SUMMARY, WORK_STATUSES } from './work'

const uuid = z.string().uuid()

export const assignBodySchema = z.object({
  assignee: z.string().trim().min(1).max(320),
  role: z.enum(ASSIGNMENT_ROLES).optional(),
  instructions: z.string().max(MAX_INSTRUCTIONS).nullable().optional(),
  depends_on_event_id: uuid.nullable().optional(),
}).strict()

const linkSchema = z.union([
  z.string().min(1).max(2000),
  z.object({ url: z.string().min(1).max(2000), label: z.string().max(200).nullable().optional() }).strict(),
])

export const workBodySchema = z.object({
  status: z.enum(WORK_STATUSES),
  summary: z.string().max(MAX_WORK_SUMMARY).nullable().optional(),
  links: z.array(linkSchema).max(MAX_WORK_LINKS * 3).optional(),
  job_ref: z.string().max(MAX_JOB_REF).nullable().optional(),
}).strict()

export const myStatusBodySchema = z.object({
  id: uuid,
  status: z.enum(ASSIGNEE_SETTABLE_STATUSES),
  from_invitation: z.boolean().optional(),
}).strict()

export type HandlerPrincipal = { db: OrgDb; userId: string }

function errorResponse(error: unknown, tag: string, userId: string) {
  if (error instanceof AssignmentError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
  }
  console.error(tag, { userId, error: error instanceof Error ? error.message : String(error) })
  return NextResponse.json({ error: 'Request could not be completed', code: 'ASSIGNMENT_INTERNAL_ERROR' }, { status: 500 })
}

async function readJson(request: Request) {
  return request.json().catch(() => null)
}

function badEventId() {
  return NextResponse.json({ error: 'Invalid event id', code: 'INVALID_EVENT_ID' }, { status: 400 })
}

/** GET event assignments (+ work item; `?options=1` adds the Assign picker's member list). */
export async function handleListEventAssignments(principal: HandlerPrincipal, request: Request, eventId: string) {
  if (!uuid.safeParse(eventId).success) return badEventId()
  try {
    const service = new EventAssignmentService(principal.db)
    const listing = await service.listForEvent(principal.userId, eventId)
    const wantsOptions = new URL(request.url).searchParams.get('options') === '1'
    const assignee_options = wantsOptions && listing.can_assign
      ? await service.assigneeOptions(principal.userId, eventId)
      : undefined
    return NextResponse.json({ success: true, data: { ...listing, ...(assignee_options ? { assignee_options } : {}) } })
  } catch (error) {
    return errorResponse(error, '[organizations.assignments.list]', principal.userId)
  }
}

export async function handleAssignEvent(principal: HandlerPrincipal, request: Request, eventId: string) {
  if (!uuid.safeParse(eventId).success) return badEventId()
  const parsed = assignBodySchema.safeParse(await readJson(request))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }
  try {
    const result = await new EventAssignmentService(principal.db).assign(principal.userId, eventId, parsed.data)
    return NextResponse.json({ success: true, data: result.assignment, created: result.created, notified: result.notified },
      { status: result.created ? 201 : 200 })
  } catch (error) {
    return errorResponse(error, '[organizations.assignments.assign]', principal.userId)
  }
}

/** DELETE ?assignment_id=<uuid> */
export async function handleDeleteAssignment(principal: HandlerPrincipal, request: Request, eventId: string) {
  if (!uuid.safeParse(eventId).success) return badEventId()
  const assignmentId = new URL(request.url).searchParams.get('assignment_id') ?? ''
  if (!uuid.safeParse(assignmentId).success) {
    return NextResponse.json({ error: 'assignment_id must be a UUID', code: 'VALIDATION_FAILED' }, { status: 400 })
  }
  try {
    await new EventAssignmentService(principal.db).remove(principal.userId, eventId, assignmentId)
    return NextResponse.json({ success: true })
  } catch (error) {
    return errorResponse(error, '[organizations.assignments.delete]', principal.userId)
  }
}

export async function handleGetWork(principal: HandlerPrincipal, eventId: string) {
  if (!uuid.safeParse(eventId).success) return badEventId()
  try {
    const work = await new EventWorkService(principal.db).get(principal.userId, eventId)
    return NextResponse.json({ success: true, data: work })
  } catch (error) {
    return errorResponse(error, '[organizations.work.get]', principal.userId)
  }
}

export async function handleSetWork(principal: HandlerPrincipal, request: Request, eventId: string) {
  if (!uuid.safeParse(eventId).success) return badEventId()
  const parsed = workBodySchema.safeParse(await readJson(request))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }
  try {
    const result = await new EventWorkService(principal.db).set(principal.userId, eventId, parsed.data)
    return NextResponse.json({ success: true, data: result.work, readied: result.readied })
  } catch (error) {
    return errorResponse(error, '[organizations.work.set]', principal.userId)
  }
}

/** GET my assignments (`?include_done=1`, `?limit=`). */
export async function handleListMyAssignments(principal: HandlerPrincipal, request: Request) {
  const params = new URL(request.url).searchParams
  const limit = Number(params.get('limit') ?? '')
  try {
    const items = await new EventAssignmentService(principal.db).listMine(principal.userId, {
      includeDone: params.get('include_done') === '1' || params.get('include_done') === 'true',
      limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
    })
    return NextResponse.json({ success: true, data: items })
  } catch (error) {
    return errorResponse(error, '[organizations.assignments.mine]', principal.userId)
  }
}

/** PATCH {id, status}: the assignee updates their own assignment. */
export async function handleSetMyAssignmentStatus(principal: HandlerPrincipal, request: Request) {
  const parsed = myStatusBodySchema.safeParse(await readJson(request))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }
  try {
    const { id, status, from_invitation } = parsed.data
    const row = await new EventAssignmentService(principal.db).setMyStatus(principal.userId, id, status, from_invitation)
    return NextResponse.json({ success: true, data: row })
  } catch (error) {
    return errorResponse(error, '[organizations.assignments.status]', principal.userId)
  }
}
