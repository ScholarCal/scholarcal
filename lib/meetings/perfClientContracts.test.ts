import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * PERF-002 client contracts. vitest runs in the node environment without a DOM
 * renderer, and `@` maps to the repo root, so app pages cannot be rendered here;
 * these pin the source shape that keeps the perf behaviour from regressing.
 */
const read = (rel: string) => readFileSync(path.resolve(__dirname, '../../', rel), 'utf8')

describe('meetings page reads (PERF-002)', () => {
  const page = read('app/(app)/meetings/page.tsx')
  const loadMeetings = page.slice(page.indexOf('const loadMeetings = useCallback'), page.indexOf('const loadMoreMeetings'))

  it('TC-PERF002-03: selecting a meeting does not rebuild loadMeetings (no list reload)', () => {
    // selectedId in the deps re-created loadMeetings, which the realtime effect
    // depends on, so every click refetched the meeting list.
    // Only list filters belong in the deps: the failed-meetings toggle and the
    // organization filter (ORG-008) reload the list by design.
    expect(loadMeetings).toMatch(/\}, \[hideFailedMeetings, organizationFilter\]\)/)
    expect(loadMeetings).not.toMatch(/\[[^\]]*selectedId[^\]]*\]\)/)
    expect(loadMeetings).toContain('setSelectedId((current) => current ?? rows[0].id)')
  })

  it('TC-PERF002-04: summary, recommendation and action-item events reuse the held transcript', () => {
    expect(page).toMatch(/keepTranscript \? Promise\.resolve\(null\) : fetch\(`\/api\/meetings\/\$\{id\}\/transcript`/)
    for (const table of ['meeting_summaries', 'meeting_recommendations', 'meeting_action_items']) {
      const start = page.indexOf(`table: '${table}'`)
      const handler = page.slice(start, page.indexOf('queueRefresh(', start) + 60)
      expect(handler).toContain('queueRefresh(changedMeetingId || undefined, true)')
    }
    // A meeting_sessions change (status, transcript_status) still refetches it.
    const sessions = page.slice(page.indexOf("table: 'meeting_sessions'"), page.indexOf("table: 'meeting_summaries'"))
    expect(sessions).toMatch(/queueRefresh\(changedMeetingId \|\| undefined\)\r?\n/)
    // Any non-reusable event in the debounce window forces a full refetch.
    expect(page).toContain('pendingReuseTranscript = pendingReuseTranscript && reuseTranscript')
  })
})

describe('note editor and app-only styles load lazily (PERF-002)', () => {
  it('TC-PERF002-05: NotesWorkspace loads the editor with next/dynamic, not a static import', () => {
    const workspace = read('src/components/notes/NotesWorkspace.tsx')
    expect(workspace).not.toMatch(/import \{ NoteWorkspaceEditor \} from '\.\/NoteWorkspaceEditor'/)
    expect(workspace).toMatch(/const loadNoteEditor = \(\) => import\('\.\/NoteWorkspaceEditor'\)/)
    expect(workspace).toMatch(/dynamic\(\(\) => loadNoteEditor\(\)/)
  })

  it('TC-PERF002-06: NoteWorkspaceEditor loads the drawing canvas on demand', () => {
    const editor = read('src/components/notes/NoteWorkspaceEditor.tsx')
    expect(editor).not.toMatch(/import \{ DrawingCanvas \} from '\.\/DrawingCanvas'/)
    expect(editor).toMatch(/dynamic\(\(\) => import\('\.\/DrawingCanvas'\)/)
  })

  it('TC-PERF002-07: driver.js, KaTeX and MathLive CSS load in the app shell, not on marketing pages', () => {
    const root = read('app/layout.tsx')
    const appShell = read('app/(app)/layout.tsx')
    for (const css of ['driver.js/dist/driver.css', 'katex/dist/katex.min.css', 'mathlive/fonts.css']) {
      expect(root).not.toContain(css)
      expect(appShell).toContain(`import '${css}'`)
    }
  })
})
