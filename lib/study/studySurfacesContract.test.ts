import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * STD-006 / STD-007: every study surface must always be able to move to the
 * next card. On 2026-11-21 the iPhone deck only advanced after a grade saved,
 * so a slow or failed save (or grade buttons under the tab bar) left the
 * person stuck on one card. These checks read the source of each surface.
 */
const ROOT = path.resolve(__dirname, '../..')
const read = (...parts: string[]) => readFileSync(path.join(ROOT, ...parts), 'utf8')

const surfaces = {
  ios: read('mobile', 'src', 'components', 'StudyDeck.tsx'),
  web: read('src', 'components', 'notes', 'FlashcardStudy.tsx'),
}

describe('study surfaces contract (STD-006, STD-007)', () => {
  it('TC-STD-006-04 grading advances before the save finishes, on every surface', () => {
    for (const [name, source] of Object.entries(surfaces)) {
      const grade = source.slice(source.indexOf('const grade = '), source.indexOf('const grade = ') + 700)
      expect(grade, name).not.toMatch(/async \(value/)
      expect(grade.indexOf('afterGrade('), name).toBeGreaterThan(-1)
      expect(grade.indexOf('afterGrade('), name).toBeLessThan(grade.indexOf('/api/study/cards/review'))
    }
  })

  it('TC-STD-006-06 every surface has Skip, and the iPhone deck swipes and keeps the grade buttons on screen', () => {
    for (const [name, source] of Object.entries(surfaces)) expect(source, name).toMatch(/skip\(current\)/)
    expect(surfaces.ios).toContain('useHorizontalSwipe(')
    expect(surfaces.ios).toContain('className="study-actions"')
    const css = read('mobile', 'src', 'styles.css')
    expect(css).toMatch(/\.study-actions \{ position: sticky; bottom: calc\(var\(--tabbar-space\)/)
  })

  it('TC-STD-007-02 the desktop companion studies flashcards on the robot, not in a panel', () => {
    const companion = read('src', 'components', 'meetings', 'DesktopCompanion.tsx')
    expect(companion).toContain('new RobotStudySession(')
    expect(companion).not.toContain('CompanionStudy')
    const robot = read('lib', 'study', 'robotStudy.ts')
    // Moving on never waits for the save.
    const next = robot.slice(robot.indexOf('next(flipped'), robot.indexOf('stop(): void'))
    expect(next.indexOf('afterGrade(')).toBeGreaterThan(-1)
    expect(next.indexOf('afterGrade(')).toBeLessThan(next.indexOf('this.deck.save('))
    expect(next).toContain('skip(session)')
  })
})
