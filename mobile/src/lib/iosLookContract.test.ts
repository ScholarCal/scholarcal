import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Guards the iPhone app's look against silent regressions (IOS-014).
 *
 * On 2026-11-20 a phone build came out looking like an old build: the plain
 * HTML bottom bar instead of the Liquid Glass UITabBar, a month label pinned
 * over the grid, and no sideways swipe. Nobody asked for any of it; the fixes
 * lived on a branch that had not reached main, and Xcode packaged a stale web
 * bundle. These checks read the source that produces each piece, so CI fails
 * the moment any of them is undone, whoever undoes it.
 */

const ROOT = path.resolve(__dirname, '../../..')
const read = (...parts: string[]) => readFileSync(path.join(ROOT, ...parts), 'utf8')

describe('iOS look contract (IOS-014)', () => {
  it('TC-IOSLOOK-1: the HTML bottom bar never renders on iOS', () => {
    const app = read('mobile', 'src', 'App.tsx')
    expect(app).toMatch(/\{nativeTabBarAvailable\(\) \? null : <nav/)
  })

  it('TC-IOSLOOK-2: the native bar is configured on relaunch, not only after the intro', () => {
    const app = read('mobile', 'src', 'App.tsx')
    expect(app).toContain('shouldConfigureNativeTabBar(')
    expect(app).not.toMatch(/if \(!user \|\| !introDone \|\| !nativeTabBarAvailable\(\)\) return/)
  })

  it('TC-IOSLOOK-3: the native tab bar keeps the system Liquid Glass and is linked into the app', () => {
    const swift = read('mobile', 'plugins', 'tabbar', 'ios', 'Sources', 'ScholarCalTabBarPlugin', 'ScholarCalTabBarPlugin.swift')
    // Any configured appearance replaces Liquid Glass with a flat background.
    // (Mentions in comments are fine; code use is not.)
    const code = swift.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n')
    expect(code).not.toMatch(/UITabBarAppearance\s*\(/)
    expect(code).not.toMatch(/\.standardAppearance|\.scrollEdgeAppearance|\.barTintColor|\.backgroundColor\s*=/)
    expect(read('ios', 'App', 'CapApp-SPM', 'Package.swift')).toContain('ScholarcalCapacitorTabbar')
    expect(read('package.json')).toContain('"@scholarcal/capacitor-tabbar"')
  })

  it('TC-IOSLOOK-4: each month in the grid keeps its own sticky label, as in build 15', () => {
    // Build 15 named every month with a small sticky label over its grid. A
    // later change removed it and the owner had to ask for it back.
    expect(read('mobile', 'src', 'components', 'MonthScroll.tsx')).toMatch(/<h2 className="month-section-title">/)
    const css = read('mobile', 'src', 'styles.css')
    const rule = css.split('\n').find((line) => line.startsWith('.month-section-title {')) ?? ''
    expect(rule).toMatch(/position:\s*sticky/)
    expect(rule).toMatch(/env\(safe-area-inset-top\)/)
    // Month view still has no separate big header above the grid.
    expect(read('mobile', 'src', 'screens', 'CalendarScreen.tsx')).toMatch(/view !== 'month' \? \(\s*<header className="calendar-header">/)
  })

  it('TC-IOSLOOK-8: Notes and Meetings keep build 15\'s plain headers, with no tagline titles', () => {
    // A merge brought back "Think on the page" and "Every word, kept" under the
    // NOTES and MEETINGS eyebrows; build 15 showed only the eyebrow.
    const notes = read('mobile', 'src', 'screens', 'NotesScreen.tsx')
    const meetings = read('mobile', 'src', 'screens', 'MeetingsScreen.tsx')
    expect(notes).not.toContain('Think on the page')
    expect(meetings).not.toContain('Every word, kept')
    expect(notes).toContain('<p className="eyebrow">NOTES</p>')
    expect(meetings).toContain('<p className="eyebrow">MEETINGS</p>')
  })

  it('TC-IOSLOOK-5: the floating calendar buttons stay glass', () => {
    const css = read('mobile', 'src', 'styles.css')
    const rule = css.split('\n').find((line) => line.startsWith('.fab-bubble {')) ?? ''
    expect(rule).toMatch(/backdrop-filter:\s*blur\(/)
    expect(rule).toMatch(/background:\s*rgba\([^)]*,\s*\.[0-4]\d*\)/)
  })

  it('TC-IOSLOOK-6: the calendar swipes sideways between periods', () => {
    const screen = read('mobile', 'src', 'screens', 'CalendarScreen.tsx')
    expect(screen).toContain('useHorizontalSwipe(')
    expect(screen).toMatch(/className="calendar-shell" \{\.\.\.swipe\}/)
  })

  it('TC-IOSLOOK-7: Xcode rebuilds the web bundle before packaging, so a build is never stale', () => {
    const pbx = read('ios', 'App', 'App.xcodeproj', 'project.pbxproj')
    expect(pbx).toContain('Build mobile assets')
    expect(pbx).toContain('npm run mobile:build')
    expect(pbx).toMatch(/cap copy ios/)
  })
})
