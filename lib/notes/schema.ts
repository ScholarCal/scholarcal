import { z } from 'zod'
import {
  NOTE_DOCUMENT_SCHEMA_VERSION,
  NoteDocumentValidationError,
  normalizeNoteDocument,
  type NoteDocument,
} from './document'

export const NOTE_TITLE_MAX_LENGTH = 300
export const NOTE_COURSE_NAME_MAX_LENGTH = 200
export const NOTE_SOURCE_EXTERNAL_ID_MAX_LENGTH = 500
export const NOTE_TAG_MAX_LENGTH = 64
export const NOTE_TAGS_MAX_COUNT = 50
export const NOTE_SOURCE_METADATA_MAX_BYTES = 64_000

const nullableUuid = z.string().uuid().nullable()
const nullableDatetime = z.string().datetime({ offset: true }).nullable()

export const noteDocumentInputSchema = z.unknown().transform<NoteDocument>((value, context) => {
  try {
    return normalizeNoteDocument(value)
  } catch (error) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: error instanceof NoteDocumentValidationError ? error.message : 'Invalid note document',
    })
    return z.NEVER
  }
})

const tagsSchema = z.array(z.string().trim().min(1).max(NOTE_TAG_MAX_LENGTH))
  .max(NOTE_TAGS_MAX_COUNT)
  .transform((tags) => [...new Set(tags)])

const sourceMetadataSchema = z.record(z.unknown()).superRefine((metadata, context) => {
  try {
    const serialized = JSON.stringify(metadata)
    if (Buffer.byteLength(serialized, 'utf8') > NOTE_SOURCE_METADATA_MAX_BYTES) {
      context.addIssue({ code: z.ZodIssueCode.too_big, maximum: NOTE_SOURCE_METADATA_MAX_BYTES, inclusive: true, type: 'string', message: 'Source metadata is too large' })
    }
  } catch {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Source metadata must be JSON serializable' })
  }
})

export const noteSourceProviderSchema = z.enum(['scholarcal', 'bettercampus', 'generic'])

export const createNoteSchema = z.object({
  title: z.string().trim().min(1).max(NOTE_TITLE_MAX_LENGTH).default('Untitled'),
  content_json: noteDocumentInputSchema.optional(),
  schema_version: z.literal(NOTE_DOCUMENT_SCHEMA_VERSION).optional().default(NOTE_DOCUMENT_SCHEMA_VERSION),
  client_mutation_id: z.string().uuid().optional(),
  course_id: nullableUuid.optional(),
  course_name: z.string().trim().min(1).max(NOTE_COURSE_NAME_MAX_LENGTH).nullable().optional(),
  meeting_id: nullableUuid.optional(),
  organization_id: nullableUuid.optional(),
  linked_event_id: nullableUuid.optional(),
  tags: tagsSchema.optional().default([]),
  source_provider: noteSourceProviderSchema.optional().default('scholarcal'),
  source_external_id: z.string().trim().min(1).max(NOTE_SOURCE_EXTERNAL_ID_MAX_LENGTH).nullable().optional(),
  source_metadata: sourceMetadataSchema.optional().default({}),
  occurred_at: nullableDatetime.optional(),
  is_pinned: z.boolean().optional().default(false),
}).strict()

const patchShape = {
  expected_version: z.number().int().positive(),
  client_mutation_id: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(NOTE_TITLE_MAX_LENGTH).optional(),
  content_json: noteDocumentInputSchema.optional(),
  course_id: nullableUuid.optional(),
  course_name: z.string().trim().min(1).max(NOTE_COURSE_NAME_MAX_LENGTH).nullable().optional(),
  meeting_id: nullableUuid.optional(),
  organization_id: nullableUuid.optional(),
  linked_event_id: nullableUuid.optional(),
  tags: tagsSchema.optional(),
  occurred_at: nullableDatetime.optional(),
  is_pinned: z.boolean().optional(),
  archived_at: nullableDatetime.optional(),
}

export const patchNoteSchema = z.object(patchShape).strict().superRefine((value, context) => {
  const mutableFields: Array<keyof typeof patchShape> = [
    'title',
    'content_json',
    'course_id',
    'course_name',
    'meeting_id',
    'organization_id',
    'linked_event_id',
    'tags',
    'occurred_at',
    'is_pinned',
    'archived_at',
  ]
  if (!mutableFields.some((field) => Object.prototype.hasOwnProperty.call(value, field))) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Provide at least one note field to update' })
  }
})

export const checkpointNoteSchema = z.object({
  expected_version: z.number().int().positive(),
  reason: z.enum(['manual', 'checkpoint', 'import', 'before_restore']).optional().default('manual'),
}).strict()

export const listNotesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  page: z.coerce.number().int().min(1).max(100_000).optional().default(1),
  course_id: z.string().uuid().optional(),
  include_archived: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
  pinned: z.enum(['true', 'false']).optional().transform((value) => value === undefined ? undefined : value === 'true'),
  // Meetings write their summary into the note they own, so the notes list is
  // also the index of recordings. This lets the workspace show one or the other.
  has_recording: z.enum(['true', 'false']).optional().transform((value) => value === undefined ? undefined : value === 'true'),
  // ORG-007: notes of one organization (caller must be an accepted member).
  organization_id: z.string().uuid().optional(),
  // ORG-007: 'shared' lists notes other people shared with the caller or
  // tagged with one of the caller's organizations. Default: the caller's own.
  view: z.enum(['mine', 'shared']).optional(),
}).strict()

export const listRevisionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  version: z.coerce.number().int().positive().optional(),
}).strict()

export type CreateNoteInput = z.infer<typeof createNoteSchema>
export type PatchNoteInput = z.infer<typeof patchNoteSchema>
export type CheckpointNoteInput = z.infer<typeof checkpointNoteSchema>
export type ListNotesQuery = z.infer<typeof listNotesQuerySchema>
export type ListRevisionsQuery = z.infer<typeof listRevisionsQuerySchema>
