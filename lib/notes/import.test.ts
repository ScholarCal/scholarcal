import { beforeEach, describe, expect, it, vi } from 'vitest'

const noteServiceMocks = vi.hoisted(() => ({
  findCanonicalNoteForMeeting: vi.fn(),
  createCanonicalNote: vi.fn(),
  checkpointCanonicalNote: vi.fn(),
}))

vi.mock('./service', () => ({
  findCanonicalNoteForMeeting: noteServiceMocks.findCanonicalNoteForMeeting,
  createCanonicalNote: noteServiceMocks.createCanonicalNote,
  checkpointCanonicalNote: noteServiceMocks.checkpointCanonicalNote,
}))
import {
  createLectureNoteImportFingerprint,
  importLectureNote,
  lectureNoteImportSchema,
  normalizeImportedTranscript,
  parsePastedTranscript,
} from './import'

const MEETING_ID = '10000000-0000-4000-8000-000000000001'
const EXISTING_MEETING_ID = '10000000-0000-4000-8000-000000000002'

beforeEach(() => {
  vi.clearAllMocks()
  noteServiceMocks.findCanonicalNoteForMeeting.mockResolvedValue(null)
  noteServiceMocks.createCanonicalNote.mockResolvedValue({ note: { id: 'note-1', version: 1 }, idempotent: false })
  noteServiceMocks.checkpointCanonicalNote.mockResolvedValue({ revision: { id: 'revision-1' }, created: true })
})

describe('lecture note imports', () => {
  it('creates a native ScholarCal note when no import provider is selected', () => {
    const parsed = lectureNoteImportSchema.parse({
      title: 'Office hours notes',
      notes_markdown: 'Review chapter five.',
      user_confirmed_import: true,
    })

    expect(parsed.source.provider).toBe('scholarcal')
  })

  it('accepts an explicit BetterCampus paste with notes', () => {
    const parsed = lectureNoteImportSchema.parse({
      title: 'Lecture 4',
      course_name: 'Biology 101',
      source: { provider: 'bettercampus' },
      notes_markdown: '## Mitosis\n\nCell division notes.',
      user_confirmed_import: true,
    })

    expect(parsed.source.provider).toBe('bettercampus')
    expect(parsed.notes_markdown).toContain('Mitosis')
  })

  it('requires content and an explicit user confirmation', () => {
    expect(lectureNoteImportSchema.safeParse({
      title: 'Lecture 4',
      source: { provider: 'bettercampus' },
      user_confirmed_import: true,
    }).success).toBe(false)

    expect(lectureNoteImportSchema.safeParse({
      title: 'Lecture 4',
      notes_markdown: 'Notes',
    }).success).toBe(false)
  })

  it('preserves MM:SS and HH:MM:SS timestamps from pasted transcripts', () => {
    expect(parsePastedTranscript(`
      [01:23] Lecturer: short timestamp
      continuation line
      01:02:03 - Student: long timestamp
    `)).toEqual([
      {
        segment_index: 0,
        text: 'Lecturer: short timestamp\ncontinuation line',
        started_at_ms: 83_000,
        ended_at_ms: 3_723_000,
      },
      {
        segment_index: 1,
        text: 'Student: long timestamp',
        started_at_ms: 3_723_000,
      },
    ])
  })

  it('keeps supplied transcript segments in their original order', () => {
    const parsed = lectureNoteImportSchema.parse({
      title: 'Lecture',
      transcript_segments: [
        { text: 'First', started_at_ms: 10 },
        { text: 'Second', started_at_ms: 20, speaker_label: 'Professor' },
      ],
      user_confirmed_import: true,
    })

    expect(normalizeImportedTranscript(parsed)).toEqual([
      { segment_index: 0, text: 'First', started_at_ms: 10 },
      { segment_index: 1, text: 'Second', started_at_ms: 20, speaker_label: 'Professor' },
    ])
  })

  it('uses an external id for stable deduplication when one is available', () => {
    const first = lectureNoteImportSchema.parse({
      title: 'Before edit',
      source: { provider: 'bettercampus', external_id: 'note-123' },
      notes_markdown: 'Original',
      user_confirmed_import: true,
    })
    const second = lectureNoteImportSchema.parse({
      title: 'After edit',
      source: { provider: 'bettercampus', external_id: 'note-123' },
      notes_markdown: 'Changed',
      user_confirmed_import: true,
    })

    expect(createLectureNoteImportFingerprint(first)).toBe(createLectureNoteImportFingerprint(second))
  })

  it('stores imported notes and transcript segments in the existing meetings model', async () => {
    const meetingInsert = vi.fn(() => ({
      select: vi.fn(() => ({
        single: vi.fn(async () => ({ data: { id: MEETING_ID }, error: null })),
      })),
    }))
    const summaryInsert = vi.fn(async () => ({ error: null }))
    const transcriptUpsert = vi.fn(async () => ({ error: null }))
    const lookup = {
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          contains: vi.fn(() => ({
            is: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({ data: null, error: null })),
            })),
          })),
        })),
      })),
      insert: meetingInsert,
    }
    const db = {
      from: vi.fn((table: string) => {
        if (table === 'meeting_sessions') return lookup
        if (table === 'meeting_summaries') return { insert: summaryInsert }
        if (table === 'meeting_transcript_segments') return { upsert: transcriptUpsert }
        throw new Error(`Unexpected table ${table}`)
      }),
    }
    const input = lectureNoteImportSchema.parse({
      title: 'Lecture 4',
      course_name: 'Biology',
      source: { provider: 'bettercampus', external_id: 'note-123' },
      notes_markdown: 'My notes',
      transcript_text: '[00:10] Introduction\n[00:20] Main topic',
      user_confirmed_import: true,
    })

    const result = await importLectureNote({ db, userId: 'user-1', input })

    expect(result).toEqual({ meetingId: MEETING_ID, noteId: 'note-1', segmentCount: 2, deduplicated: false })
    expect(meetingInsert).toHaveBeenCalledWith(expect.objectContaining({
      user_id: 'user-1',
      title: 'Lecture 4',
      status: 'completed',
      metadata: expect.objectContaining({
        kind: 'lecture_note',
        quota_exempt_reason: 'note_import',
        content_origin: 'user_import',
        import_provider: 'bettercampus',
        course_name: 'Biology',
      }),
    }))
    expect(summaryInsert).toHaveBeenCalledWith(expect.objectContaining({
      meeting_id: MEETING_ID,
      summary_markdown: 'My notes',
    }))
    expect(transcriptUpsert).toHaveBeenCalledWith([
      expect.objectContaining({ meeting_id: MEETING_ID, segment_index: 0, started_at_ms: 10_000 }),
      expect.objectContaining({ meeting_id: MEETING_ID, segment_index: 1, started_at_ms: 20_000 }),
    ], { onConflict: 'meeting_id,segment_index' })
    expect(noteServiceMocks.createCanonicalNote).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      input: expect.objectContaining({ meeting_id: MEETING_ID, source_provider: 'bettercampus' }),
      options: { contentMarkdownOverride: 'My notes' },
    }))
    expect(noteServiceMocks.checkpointCanonicalNote).toHaveBeenCalledWith(expect.objectContaining({
      noteId: 'note-1',
      input: { expected_version: 1, reason: 'import' },
    }))
  })

  it('atomically releases the note reservation and removes the partial import when checkpointing fails', async () => {
    noteServiceMocks.checkpointCanonicalNote.mockRejectedValueOnce(new Error('checkpoint unavailable'))
    const meetingInsert = vi.fn(() => ({
      select: vi.fn(() => ({
        single: vi.fn(async () => ({ data: { id: MEETING_ID }, error: null })),
      })),
    }))
    const summaryInsert = vi.fn(async () => ({ error: null }))
    const cleanupRpc = vi.fn(async () => ({
      data: { releasedReservations: 1, deletedNotes: 1, deletedMeetings: 1 },
      error: null,
    }))
    const db = {
      rpc: cleanupRpc,
      from: vi.fn((table: string) => {
        if (table === 'meeting_sessions') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                contains: vi.fn(() => ({
                  is: vi.fn(() => ({
                    maybeSingle: vi.fn(async () => ({ data: null, error: null })),
                  })),
                })),
              })),
            })),
            insert: meetingInsert,
          }
        }
        if (table === 'meeting_summaries') return { insert: summaryInsert }
        throw new Error(`Unexpected table ${table}`)
      }),
    }
    const input = lectureNoteImportSchema.parse({
      title: 'Lecture with failed checkpoint',
      notes_markdown: 'Partial notes',
      user_confirmed_import: true,
    })

    await expect(importLectureNote({ db, userId: 'user-1', input }))
      .rejects.toThrow('checkpoint unavailable')

    expect(cleanupRpc).toHaveBeenCalledWith('cleanup_failed_note_import', {
      p_user_id: 'user-1',
      p_meeting_id: MEETING_ID,
      p_reason: 'note_import_assembly_failed',
    })
  })

  it('returns an existing imported note without inserting a duplicate', async () => {
    const insert = vi.fn()
    const db = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            contains: vi.fn(() => ({
              is: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({ data: { id: EXISTING_MEETING_ID }, error: null })),
              })),
            })),
          })),
        })),
        insert,
      })),
    }
    const input = lectureNoteImportSchema.parse({
      title: 'Lecture',
      notes_markdown: 'Already saved',
      user_confirmed_import: true,
    })

    await expect(importLectureNote({ db, userId: 'user-1', input })).resolves.toEqual({
      meetingId: EXISTING_MEETING_ID,
      noteId: 'note-1',
      segmentCount: 0,
      deduplicated: true,
    })
    expect(insert).not.toHaveBeenCalled()
  })
})
