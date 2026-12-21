import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PRIMARY_TABS, activeBarButton } from '../../mobile/src/lib/tabNavigation'

describe('Notes navigation', () => {
  it('keeps Notes prominent and active throughout the web workspace', () => {
    const sidebar = fs.readFileSync(path.resolve(__dirname, 'Sidebar.tsx'), 'utf8')
    const calendarIndex = sidebar.indexOf("label: 'Calendar'")
    const notesIndex = sidebar.indexOf("label: 'Notes'")
    // Whatever sits directly below Notes — Study until the video summaries
    // surface replaced it. The point of the assertion is Notes' position near
    // the top, not the identity of its neighbour.
    const nextItemIndex = sidebar.indexOf("label: 'Videos'")

    expect(calendarIndex).toBeGreaterThan(-1)
    expect(nextItemIndex).toBeGreaterThan(-1)
    expect(notesIndex).toBeGreaterThan(calendarIndex)
    expect(notesIndex).toBeLessThan(nextItemIndex)
    expect(sidebar).toContain("href: '/notes'")
    expect(sidebar).toContain('pathname.startsWith(`${item.href}/`)')
    expect(sidebar).toContain("'notes-link'")
  })

  it('exposes Notes as a first-class native app tab', () => {
    // Asserted against the registry rather than its source spelling: this test
    // broke once already when the bar moved into tabNavigation, and matching
    // the literal entry would break again the moment that entry gains a field.
    // The property worth protecting is that Notes is *primary* — in the bar
    // itself, not behind More.
    expect(PRIMARY_TABS.map((tab) => tab.id)).toContain('notes')
    expect(activeBarButton('notes')).toBe('notes')

    const app = fs.readFileSync(path.resolve(__dirname, '../../mobile/src/App.tsx'), 'utf8')
    expect(app).toContain('notes: NotebookPen')
    expect(app).toContain("tab === 'notes'")
    expect(app).toContain('data-tab={id}')
    expect(app).toContain('aria-label={`${label} tab`}')
  })
})
