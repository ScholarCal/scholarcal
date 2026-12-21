import { createHash } from 'node:crypto'
import { z } from 'zod'
import { markdownToNoteDocument } from './document'
import { createNoteSchema } from './schema'
import {
  checkpointCanonicalNote,
  createCanonicalNote,
  findCanonicalNoteForMeeting,
  type NoteRow,
} from './service'

const MAX_NOTE_LENGTH = 500_000
const MAX_TRANSCRIPT_LENGTH = 2_000_000
const MAX_TRANSCRIPT_SEGMENTS = 5_000

const importedTranscriptSegmentSchema = z.object({
  text: z.string().trim().min(1).max(20_000),
  started_at_ms: z.number().int().min(0).optional(),
  ended_at_ms: z.number().int().min(0).optional(),
  speaker_label: z.string().trim().min(1).max(120).optional(),
}).refine(
  (segment) => segment.ended_at_ms === undefined
    || segment.started_at_ms === undefined
    || segment.ended_at_ms >= segment.started_at_ms,
  { message: 'ended_at_ms must be greater than or equal to started_at_ms' },
)

export const lectureNoteImportSchema = z.object({
  title: z.string().trim().min(1).max(300),
  course_name: z.string().trim().min(1).max(200).optional(),
  occurred_at: z.string().datetime().optional(),
  source: z.object({
    provider: z.enum(['scholarcal', 'bettercampus', 'generic']).default('scholarcal'),
    external_id: z.string().trim().min(1).max(500).optional(),
  }).default({ provider: 'scholarcal' }),
  notes_markdown: z.string().trim().min(1).max(MAX_NOTE_LENGTH).optional(),
  transcript_text: z.string().trim().min(1).max(MAX_TRANSCRIPT_LENGTH).optional(),
  transcript_segments: z.array(importedTranscriptSegmentSchema)
    .min(1)
    .max(MAX_TRANSCRIPT_SEGMENTS)
    .optional(),
  user_confirmed_import: z.literal(true),
}).refine(
  (input) => Boolean(input.notes_markdown || input.transcript_text || input.transcript_segments?.length),
  { message: 'Provide notes_markdown, transcript_text, or transcript_segments' },
)

export type LectureNoteImportInput = z.infer<typeof lectureNoteImportSchema>

export type NormalizedTranscriptSegment = {
  segment_index: number
  text: string
  started_at_ms?: number
  ended_at_ms?: number
  speaker_label?: string
}

function timestampToMilliseconds(first: string, second: string, third?: string): number {
  if (third !== undefined) {
    return ((Number(first) * 60 * 60) + (Number(second) * 60) + Number(third)) * 1000
  }
  return ((Number(first) * 60) + Number(second)) * 1000
}

/**
 * Converts pasted lecture transcripts into timestamped segments while
 * accepting both MM:SS and HH:MM:SS prefixes. Continuation lines remain with
 * the preceding timestamp so a paste never loses paragraph content.
 */
export function parsePastedTranscript(text: string): NormalizedTranscriptSegment[] {
  const timestampPattern = /^\s*(?:\[|\()?([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?(?:\]|\))?\s*(?:[-–—]\s*)?(.*)$/
  const segments: Array<Omit<NormalizedTranscriptSegment, 'segment_index'>> = []

  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim()
    if (!line) continue

    const timestampMatch = line.match(timestampPattern)
    if (timestampMatch) {
      const [, first, second, third, remainder] = timestampMatch
      const secondValue = Number(second)
      const thirdValue = third === undefined ? undefined : Number(third)
      if (secondValue < 60 && (thirdValue === undefined || thirdValue < 60)) {
        const body = remainder.trim()
        if (body) {
          segments.push({
            text: body,
            started_at_ms: timestampToMilliseconds(first, second, third),
          })
        }
        continue
      }
    }

    const previous = segments.at(-1)
    if (previous) {
      previous.text = `${previous.text}\n${line}`
    } else {
      segments.push({ text: line })
    }
  }

  if (segments.length === 0) return []

  return segments.slice(0, MAX_TRANSCRIPT_SEGMENTS).map((segment, index, all) => {
    const nextStartedAt = all[index + 1]?.started_at_ms
    return {
      segment_index: index,
      ...segment,
      ...(segment.started_at_ms !== undefined && nextStartedAt !== undefined && nextStartedAt >= segment.started_at_ms
        ? { ended_at_ms: nextStartedAt }
        : {}),
    }
  })
}

export function normalizeImportedTranscript(input: LectureNoteImportInput): NormalizedTranscriptSegment[] {
  if (input.transcript_segments?.length) {
    return input.transcript_segments.map((segment, segmentIndex) => ({
      segment_index: segmentIndex,
      ...segment,
    }))
  }

  if (!input.transcript_text) return []
  return parsePastedTranscript(input.transcript_text)
}

export function createLectureNoteImportFingerprint(input: LectureNoteImportInput): string {
  const identity = input.source.external_id
    ? `${input.source.provider}:${input.source.external_id}`
    : JSON.stringify({
      provider: input.source.provider,
      title: input.title,
      course_name: input.course_name ?? null,
      occurred_at: input.occurred_at ?? null,
      notes_markdown: input.notes_markdown ?? null,
      transcript_text: input.transcript_text ?? null,
      transcript_segments: input.transcript_segments ?? null,
    })

  return createHash('sha256').update(identity).digest('hex')
}

async function findExistingImport(db: any, userId: string, fingerprint: string): Promise<string | null> {
  const { data, error } = await db
    .from('meeting_sessions')
    .select('id')
    .eq('user_id', userId)
    .contains('metadata', { import_fingerprint: fingerprint })
    .is('deleted_at', null)
    .maybeSingle()

  if (error) throw new Error('Failed to check for an existing lecture note import')
  return data?.id ?? null
}

async function ensureCanonicalNote({
  db,
  userId,
  meetingId,
  occurredAt,
  fingerprint,
  input,
}: {
  db: any
  userId: string
  meetingId: string
  occurredAt: string
  fingerprint: string
  input: LectureNoteImportInput
}): Promise<NoteRow> {
  const linked = await findCanonicalNoteForMeeting({ db, userId, meetingId })
  if (linked) return linked

  const canonicalInput = createNoteSchema.parse({
    title: input.title,
    content_json: input.notes_markdown ? markdownToNoteDocument(input.notes_markdown) : undefined,
    course_name: input.course_name ?? null,
    meeting_id: meetingId,
    tags: ['lecture-note', `import:${input.source.provider}`],
    source_provider: input.source.provider,
    source_external_id: input.source.external_id ?? null,
    source_metadata: {
      content_origin: input.source.provider === 'scholarcal' ? 'user_authored' : 'user_import',
      import_fingerprint: fingerprint,
    },
    occurred_at: occurredAt,
  })
  const created = await createCanonicalNote({
    db,
    userId,
    input: canonicalInput,
    options: { contentMarkdownOverride: input.notes_markdown ?? null },
  })
  await checkpointCanonicalNote({
    db,
    userId,
    noteId: created.note.id,
    input: { expected_version: created.note.version, reason: 'import' },
  })
  return created.note
}

export async function importLectureNote({
  db,
  userId,
  input,
}: {
  db: any
  userId: string
  input: LectureNoteImportInput
}): Promise<{ meetingId: string; noteId: string; segmentCount: number; deduplicated: boolean }> {
  const fingerprint = createLectureNoteImportFingerprint(input)
  const existingMeetingId = await findExistingImport(db, userId, fingerprint)
  if (existingMeetingId) {
    const occurredAt = input.occurred_at ?? new Date().toISOString()
    const note = await ensureCanonicalNote({
      db,
      userId,
      meetingId: existingMeetingId,
      occurredAt,
      fingerprint,
      input,
    })
    return { meetingId: existingMeetingId, noteId: note.id, segmentCount: 0, deduplicated: true }
  }

  const transcriptSegments = normalizeImportedTranscript(input)
  const occurredAt = input.occurred_at ?? new Date().toISOString()
  const metadata = {
    kind: 'lecture_note',
    quota_exempt_reason: 'note_import',
    content_origin: input.source.provider === 'scholarcal' ? 'user_authored' : 'user_import',
    import_fingerprint: fingerprint,
    import_provider: input.source.provider,
    import_external_id: input.source.external_id ?? null,
    course_name: input.course_name ?? null,
    imported_at: new Date().toISOString(),
  }

  const { data: meeting, error: meetingError } = await db
    .from('meeting_sessions')
    .insert({
      user_id: userId,
      title: input.title,
      source: 'api',
      status: 'completed',
      tags: ['lecture-note', `import:${input.source.provider}`],
      capture_audio: false,
      capture_screen: false,
      capture_system_audio: false,
      consent_confirmed: false,
      transcript_status: transcriptSegments.length > 0 ? 'ready' : 'pending',
      summary_status: input.notes_markdown ? 'ready' : 'pending',
      recommendations_status: 'pending',
      started_at: occurredAt,
      stopped_at: occurredAt,
      metadata,
    })
    .select('id')
    .single()

  if (meetingError || !meeting?.id) {
    if (meetingError?.code === '23505') {
      const duplicateMeetingId = await findExistingImport(db, userId, fingerprint)
      if (duplicateMeetingId) {
        const note = await ensureCanonicalNote({
          db,
          userId,
          meetingId: duplicateMeetingId,
          occurredAt,
          fingerprint,
          input,
        })
        return { meetingId: duplicateMeetingId, noteId: note.id, segmentCount: 0, deduplicated: true }
      }
    }
    throw new Error(meetingError?.message ?? 'Failed to create imported lecture note')
  }

  const cleanup = async () => {
    const { error } = await db.rpc('cleanup_failed_note_import', {
      p_user_id: userId,
      p_meeting_id: meeting.id,
      p_reason: 'note_import_assembly_failed',
    })
    if (error) throw new Error(`Failed to clean up the partial lecture note: ${error.message}`)
  }

  if (input.notes_markdown) {
    const { error: noteError } = await db.from('meeting_summaries').insert({
      meeting_id: meeting.id,
      user_id: userId,
      style: 'detailed',
      headline: input.title,
      summary_markdown: input.notes_markdown,
      decisions: [],
      risks: [],
    })
    if (noteError) {
      await cleanup()
      throw new Error(noteError.message ?? 'Failed to save imported lecture notes')
    }
  }

  if (transcriptSegments.length > 0) {
    const { error: transcriptError } = await db.from('meeting_transcript_segments').upsert(
      transcriptSegments.map((segment) => ({
        meeting_id: meeting.id,
        user_id: userId,
        ...segment,
      })),
      { onConflict: 'meeting_id,segment_index' },
    )
    if (transcriptError) {
      await cleanup()
      throw new Error(transcriptError.message ?? 'Failed to save imported lecture transcript')
    }
  }

  let note: NoteRow
  try {
    note = await ensureCanonicalNote({
      db,
      userId,
      meetingId: meeting.id,
      occurredAt,
      fingerprint,
      input,
    })
  } catch (error) {
    await cleanup()
    throw error
  }

  return {
    meetingId: meeting.id,
    noteId: note.id,
    segmentCount: transcriptSegments.length,
    deduplicated: false,
  }
}
