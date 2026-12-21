import { findDuplicateActiveTask } from '@/lib/tasks/dedup'

export type CanvasAssignmentEffortBasis =
  | 'title'
  | 'points_possible'
  | 'submission_type'
  | 'default'

export type CanvasAssignmentEffort = {
  hours: number
  basis: CanvasAssignmentEffortBasis
  rationale: string
  version: 1
}

type CanvasAssignmentProjection = {
  externalEventId: string
  title: string
  description: string | null
  endTime: string
  sourceMetadata?: Record<string, unknown>
}

type CanvasEstimateMetadata = {
  hours?: unknown
  generated_hours?: unknown
  owner_override_preserved?: unknown
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : null
}

function effort(
  hours: number,
  basis: CanvasAssignmentEffortBasis,
  rationale: string,
): CanvasAssignmentEffort {
  return { hours, basis, rationale, version: 1 }
}

/**
 * Canvas exposes points and submission modes, not an effort duration. Keep this
 * deterministic and bounded so the value can be explained and safely revised.
 */
export function estimateCanvasAssignmentEffort(input: {
  title: string
  sourceMetadata?: Record<string, unknown>
}): CanvasAssignmentEffort {
  const title = input.title.toLowerCase()
  const metadata = input.sourceMetadata ?? {}

  if (/\b(final|midterm|exam|test)\b/.test(title)) {
    return effort(6, 'title', 'The assignment title identifies an exam or major test.')
  }
  if (/\b(project|paper|essay|presentation)\b/.test(title)) {
    return effort(4, 'title', 'The assignment title identifies a project or substantial written deliverable.')
  }
  if (/\bquiz\b/.test(title)) {
    return effort(2, 'title', 'The assignment title identifies a quiz.')
  }

  const points = finiteNumber(metadata.points_possible)
  if (points !== null && points > 0) {
    if (points <= 10) return effort(1, 'points_possible', `Canvas lists ${points} possible points.`)
    if (points <= 25) return effort(1.5, 'points_possible', `Canvas lists ${points} possible points.`)
    if (points <= 50) return effort(2, 'points_possible', `Canvas lists ${points} possible points.`)
    if (points <= 100) return effort(3, 'points_possible', `Canvas lists ${points} possible points.`)
    if (points <= 200) return effort(4, 'points_possible', `Canvas lists ${points} possible points.`)
    return effort(6, 'points_possible', `Canvas lists ${points} possible points; the default is capped at 6 hours.`)
  }

  if (/\b(assignment|problem set|homework|lab)\b/.test(title)) {
    return effort(3, 'title', 'The assignment title identifies homework, a problem set, or a lab.')
  }

  const submissionTypes = Array.isArray(metadata.submission_types)
    ? metadata.submission_types.filter((value): value is string => typeof value === 'string')
    : []
  if (submissionTypes.includes('online_quiz')) {
    return effort(2, 'submission_type', 'Canvas identifies this as an online quiz.')
  }
  if (submissionTypes.some((type) =>
    ['online_upload', 'online_text_entry', 'media_recording', 'external_tool'].includes(type)
  )) {
    return effort(3, 'submission_type', 'Canvas identifies a submitted deliverable but provides no duration.')
  }

  return effort(3, 'default', 'Canvas provides no usable effort signal, so ScholarCal uses a 3-hour default.')
}

function previousCanvasEstimate(metadata: Record<string, unknown>): CanvasEstimateMetadata {
  return asRecord(metadata.canvas_estimate) as CanvasEstimateMetadata
}

function shouldPreserveExistingEstimate(
  currentEstimate: unknown,
  metadata: Record<string, unknown>,
): boolean {
  const current = finiteNumber(currentEstimate)
  if (current === null) return false

  const previous = previousCanvasEstimate(metadata)
  if (previous.owner_override_preserved === true) return true

  const previousGenerated =
    finiteNumber(previous.generated_hours) ??
    finiteNumber(previous.hours)
  if (previousGenerated === null) return true
  return current !== previousGenerated
}

function taskMetadata(input: {
  existingMetadata: Record<string, unknown>
  sourceMetadata: Record<string, unknown>
  externalEventId?: string
  estimate: CanvasAssignmentEffort
  effectiveHours: number
  existingEstimatePreserved: boolean
}) {
  const rationale = input.existingEstimatePreserved
    ? `The existing ${input.effectiveHours}-hour task estimate was preserved. ${input.estimate.rationale}`
    : input.estimate.rationale

  return {
    ...input.existingMetadata,
    source: 'canvas_sync',
    external_event_id: input.externalEventId ?? null,
    source_metadata: input.sourceMetadata,
    canvas_estimate: {
      version: input.estimate.version,
      hours: input.effectiveHours,
      basis: input.existingEstimatePreserved ? 'existing_estimate' : input.estimate.basis,
      rationale,
      generated_hours: input.estimate.hours,
      generated_basis: input.estimate.basis,
      owner_override_preserved: input.existingEstimatePreserved,
    },
  }
}

/**
 * Projects a Canvas deadline into the task inbox. This function intentionally
 * has no calendar/task-block write path; proposals are generated separately.
 */
export async function syncCanvasAssignmentTask({
  db,
  userId,
  normalizedEvent,
  externalEventId,
}: {
  db: any
  userId: string
  normalizedEvent: CanvasAssignmentProjection
  externalEventId?: string
}) {
  const dueAt = new Date(normalizedEvent.endTime)
  if (Number.isNaN(dueAt.getTime())) {
    throw new Error('Canvas assignment has an invalid due date')
  }

  const sourceMetadata = normalizedEvent.sourceMetadata ?? {}
  const estimate = estimateCanvasAssignmentEffort({
    title: normalizedEvent.title,
    sourceMetadata,
  })
  const priority = /\b(exam|midterm|final|test)\b/i.test(normalizedEvent.title)
    ? 'high'
    : 'medium'

  const { data: existingTask, error: existingError } = await db
    .from('tasks')
    .select('*')
    .eq('user_id', userId)
    .eq('source_type', 'canvas_assignment')
    .eq('source_ref', normalizedEvent.externalEventId)
    .maybeSingle()
  if (existingError) throw new Error(existingError.message)

  if (existingTask) {
    const existingMetadata = asRecord(existingTask.study_plan_metadata)
    const existingEstimatePreserved = shouldPreserveExistingEstimate(
      existingTask.estimated_hours,
      existingMetadata,
    )
    const effectiveHours = existingEstimatePreserved
      ? finiteNumber(existingTask.estimated_hours) as number
      : estimate.hours

    const { data: updatedTask, error: updateError } = await db
      .from('tasks')
      .update({
        title: normalizedEvent.title,
        notes: normalizedEvent.description ?? null,
        due_at: dueAt.toISOString(),
        priority,
        status: existingTask.status ?? 'ready',
        estimated_hours: effectiveHours,
        study_plan_metadata: taskMetadata({
          existingMetadata,
          sourceMetadata,
          externalEventId,
          estimate,
          effectiveHours,
          existingEstimatePreserved,
        }),
        updated_at: new Date().toISOString(),
      })
      .eq('id', existingTask.id)
      .eq('user_id', userId)
      .select('*')
      .single()
    if (updateError || !updatedTask) {
      throw new Error(updateError?.message ?? 'Failed to update Canvas assignment task')
    }

    return {
      task: updatedTask,
      estimate,
      ownerEstimatePreserved: existingEstimatePreserved,
      created: false,
    }
  }

  // Preserve the existing ICS/Canvas cross-feed dedup invariant.
  const dayStart = new Date(Date.UTC(
    dueAt.getUTCFullYear(),
    dueAt.getUTCMonth(),
    dueAt.getUTCDate(),
  ))
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000)
  const { data: sameDayTasks, error: sameDayError } = await db
    .from('tasks')
    .select('*')
    .eq('user_id', userId)
    .in('status', ['inbox', 'ready', 'scheduled', 'in_progress'])
    .gte('due_at', dayStart.toISOString())
    .lt('due_at', dayEnd.toISOString())
  if (sameDayError) throw new Error(sameDayError.message)

  const duplicate = findDuplicateActiveTask(sameDayTasks ?? [], {
    title: normalizedEvent.title,
    dueAt: dueAt.toISOString(),
  })
  if (duplicate) {
    const duplicateEstimate = finiteNumber(
      (duplicate as typeof duplicate & { estimated_hours?: unknown }).estimated_hours,
    )
    return {
      task: duplicate,
      estimate,
      ownerEstimatePreserved: duplicateEstimate !== null,
      created: false,
      deduplicated: true,
    }
  }

  const metadata = taskMetadata({
    existingMetadata: {},
    sourceMetadata,
    externalEventId,
    estimate,
    effectiveHours: estimate.hours,
    existingEstimatePreserved: false,
  })
  const { data: createdTask, error: insertError } = await db
    .from('tasks')
    .insert({
      user_id: userId,
      source_type: 'canvas_assignment',
      source_ref: normalizedEvent.externalEventId,
      title: normalizedEvent.title,
      notes: normalizedEvent.description ?? null,
      due_at: dueAt.toISOString(),
      priority,
      estimated_hours: estimate.hours,
      status: 'ready',
      study_plan_metadata: metadata,
    })
    .select('*')
    .single()
  if (insertError || !createdTask) {
    if (insertError?.code === '23505') {
      const { data: racedTask, error: racedTaskError } = await db
        .from('tasks')
        .select('*')
        .eq('user_id', userId)
        .eq('source_type', 'canvas_assignment')
        .eq('source_ref', normalizedEvent.externalEventId)
        .maybeSingle()
      if (!racedTaskError && racedTask) {
        return {
          task: racedTask,
          estimate,
          ownerEstimatePreserved: finiteNumber(racedTask.estimated_hours) !== null,
          created: false,
          idempotent: true,
        }
      }
    }
    throw new Error(insertError?.message ?? 'Failed to create Canvas assignment task')
  }

  return {
    task: createdTask,
    estimate,
    ownerEstimatePreserved: false,
    created: true,
  }
}
