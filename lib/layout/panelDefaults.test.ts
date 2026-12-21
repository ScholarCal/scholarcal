import { describe, expect, it } from 'vitest'
import { assistantStartsHidden, eventsSidebarStartsOpen } from './panelDefaults'

describe('dashboard panel defaults', () => {
  it('TC-LAY-01: the assistant starts collapsed unless someone opened it', () => {
    expect(assistantStartsHidden(null)).toBe(true)
    expect(assistantStartsHidden('1')).toBe(true)
    expect(assistantStartsHidden('0')).toBe(false)
  })

  it('TC-LAY-02: the events sidebar starts shown unless someone hid it', () => {
    expect(eventsSidebarStartsOpen(null)).toBe(true)
    expect(eventsSidebarStartsOpen('1')).toBe(true)
    expect(eventsSidebarStartsOpen('0')).toBe(false)
  })
})
