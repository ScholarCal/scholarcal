import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations_archive/20260715100000_create_notes_system.sql'),
  'utf8',
)

describe('notes database migration contract', () => {
  it('enables owner-scoped RLS for notes and immutable revisions', () => {
    expect(migration).toContain('ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY')
    expect(migration).toContain('ALTER TABLE public.note_revisions ENABLE ROW LEVEL SECURITY')
    expect(migration).toContain('CREATE POLICY notes_update_own')
    expect(migration).toContain('WITH CHECK (auth.uid() = user_id)')
    expect(migration).not.toContain('CREATE POLICY note_revisions_update')
  })

  it('binds revision ownership to the same note owner', () => {
    expect(migration).toContain('FOREIGN KEY (note_id, user_id)')
    expect(migration).toContain('REFERENCES public.notes(id, user_id)')
    expect(migration).toContain('UNIQUE (note_id, version)')
  })

  it('rejects cross-owner course/meeting links and backfills legacy lecture notes', () => {
    expect(migration).toContain('enforce_note_link_ownership')
    expect(migration).toContain('c.id = NEW.course_id AND c.user_id = NEW.user_id')
    expect(migration).toContain('m.id = NEW.meeting_id AND m.user_id = NEW.user_id')
    expect(migration).toContain("m.metadata ->> 'kind' = 'lecture_note'")
    expect(migration).toContain("'legacy_backfill', true")
  })
})
