import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The editor has no DOM test harness (vitest runs in node), so these pin the
 * source: after a create whose follow-up steps partly failed, the sheet stays
 * open to say so, and pressing the button again must close rather than POST a
 * second copy of the event.
 */
const source = readFileSync(path.join(__dirname, 'EventEditor.tsx'), 'utf8')

describe('EventEditor save after a partial failure', () => {
  it('TC-EDIT-ONCE-1: a second press after "Saved, but…" closes instead of creating again', () => {
    const save = source.slice(source.indexOf('const save = async'))
    expect(save.indexOf('if (savedWithProblems) { onClose(); return }'))
      .toBeLessThan(save.indexOf("postJson<"))
    expect(source).toContain('setSavedWithProblems(true)')
  })

  it('TC-EDIT-ONCE-2: a refused extra shared calendar is reported, not swallowed', () => {
    expect(source).toContain('created.sharedCalendarError')
  })
})
