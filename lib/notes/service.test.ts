import { describe, expect, it } from 'vitest'
import { patchNoteSchema } from './schema'
import {
  NotesServiceError,
  checkpointCanonicalNote,
  patchCanonicalNote,
  type NoteRow,
} from './service'

const NOTE_ID = '10000000-0000-4000-8000-000000000001'
const USER_ID = '20000000-0000-4000-8000-000000000002'

function initialNote(): NoteRow {
  return {
    id: NOTE_ID,
    user_id: USER_ID,
    title: 'Original',
    content_json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Original' }] }] },
    content_markdown: 'Original',
    plain_text: 'Original',
    excerpt: 'Original',
    schema_version: 1,
    version: 1,
    last_mutation_id: null,
    course_id: null,
    course_name: null,
    meeting_id: null,
    tags: [],
    source_provider: 'scholarcal',
    source_external_id: null,
    source_metadata: {},
    occurred_at: null,
    is_pinned: false,
    archived_at: null,
    deleted_at: null,
    created_at: '2026-07-15T00:00:00.000Z',
    updated_at: '2026-07-15T00:00:00.000Z',
  }
}

type Filter = { kind: 'eq' | 'is'; key: string; value: unknown }

class MemoryDb {
  notes: NoteRow[] = [initialNote()]
  revisions: Array<Record<string, unknown>> = []

  private rows(table: string): Array<Record<string, unknown>> {
    return table === 'notes' ? this.notes as unknown as Array<Record<string, unknown>> : this.revisions
  }

  private matches(row: Record<string, unknown>, filters: Filter[]) {
    return filters.every((filter) => filter.kind === 'eq'
      ? row[filter.key] === filter.value
      : filter.value === null ? row[filter.key] === null : row[filter.key] === filter.value)
  }

  from(table: string) {
    const db = this
    return {
      select() {
        const filters: Filter[] = []
        const chain: any = {
          eq(key: string, value: unknown) { filters.push({ kind: 'eq', key, value }); return chain },
          is(key: string, value: unknown) { filters.push({ kind: 'is', key, value }); return chain },
          order() { return chain },
          limit() { return chain },
          async maybeSingle() {
            return { data: db.rows(table).find((row) => db.matches(row, filters)) ?? null, error: null }
          },
        }
        return chain
      },
      update(values: Record<string, unknown>) {
        const filters: Filter[] = []
        const chain: any = {
          eq(key: string, value: unknown) { filters.push({ kind: 'eq', key, value }); return chain },
          is(key: string, value: unknown) { filters.push({ kind: 'is', key, value }); return chain },
          select() { return chain },
          async maybeSingle() {
            const index = db.rows(table).findIndex((row) => db.matches(row, filters))
            if (index < 0) return { data: null, error: null }
            const updated = { ...db.rows(table)[index], ...values }
            if (typeof updated.plain_text === 'string') updated.excerpt = updated.plain_text.slice(0, 280)
            db.rows(table)[index] = updated
            return { data: updated, error: null }
          },
        }
        return chain
      },
      insert(values: Record<string, unknown>) {
        return {
          select() {
            return {
              async single() {
                if (table === 'note_revisions' && db.revisions.some((revision) => revision.note_id === values.note_id && revision.version === values.version)) {
                  return { data: null, error: { code: '23505' } }
                }
                const created = { id: `revision-${db.revisions.length + 1}`, created_at: new Date().toISOString(), ...values }
                db.rows(table).push(created)
                return { data: created, error: null }
              },
            }
          },
        }
      },
    }
  }
}

describe('canonical note saves', () => {
  it('uses expected_version so only one concurrent autosave wins', async () => {
    const db = new MemoryDb()
    const first = patchNoteSchema.parse({
      expected_version: 1,
      client_mutation_id: '30000000-0000-4000-8000-000000000003',
      title: 'First writer',
    })
    const second = patchNoteSchema.parse({
      expected_version: 1,
      client_mutation_id: '40000000-0000-4000-8000-000000000004',
      title: 'Second writer',
    })

    const results = await Promise.allSettled([
      patchCanonicalNote({ db, userId: USER_ID, noteId: NOTE_ID, input: first }),
      patchCanonicalNote({ db, userId: USER_ID, noteId: NOTE_ID, input: second }),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toBeInstanceOf(NotesServiceError)
    expect(rejected.reason.code).toBe('NOTE_VERSION_CONFLICT')
    expect(db.notes[0].version).toBe(2)
  })

  it('treats a repeated mutation id as an idempotent successful retry', async () => {
    const db = new MemoryDb()
    const input = patchNoteSchema.parse({
      expected_version: 1,
      client_mutation_id: '30000000-0000-4000-8000-000000000003',
      title: 'Saved once',
    })

    const first = await patchCanonicalNote({ db, userId: USER_ID, noteId: NOTE_ID, input })
    const retry = await patchCanonicalNote({ db, userId: USER_ID, noteId: NOTE_ID, input })

    expect(first.idempotent).toBe(false)
    expect(retry.idempotent).toBe(true)
    expect(retry.note.version).toBe(2)
    expect(db.notes[0].version).toBe(2)
  })

  it('derives plain text and Markdown from semantic equation nodes', async () => {
    const db = new MemoryDb()
    const input = patchNoteSchema.parse({
      expected_version: 1,
      content_json: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Energy: ' }, { type: 'inlineMath', attrs: { latex: 'E=mc^2' } }] },
          { type: 'blockMath', attrs: { latex: '\\nabla \\cdot \\vec{E}=\\rho/\\epsilon_0' } },
        ],
      },
    })

    const result = await patchCanonicalNote({ db, userId: USER_ID, noteId: NOTE_ID, input })

    expect(result.note.plain_text).toContain('$E=mc^2$')
    expect(result.note.content_markdown).toContain('$$\n\\nabla \\cdot \\vec{E}=\\rho/\\epsilon_0\n$$')
    expect(result.note.excerpt).toBe(result.note.plain_text.slice(0, 280))
  })

  it('creates checkpoints explicitly without snapshotting ordinary autosaves', async () => {
    const db = new MemoryDb()
    const input = patchNoteSchema.parse({ expected_version: 1, title: 'Autosaved' })
    const saved = await patchCanonicalNote({ db, userId: USER_ID, noteId: NOTE_ID, input })
    expect(db.revisions).toHaveLength(0)

    const checkpoint = await checkpointCanonicalNote({
      db,
      userId: USER_ID,
      noteId: NOTE_ID,
      input: { expected_version: saved.note.version, reason: 'manual' },
    })
    expect(checkpoint.created).toBe(true)
    expect(db.revisions).toHaveLength(1)
    expect(db.revisions[0]).toMatchObject({ note_id: NOTE_ID, version: 2, reason: 'manual' })
  })
})
