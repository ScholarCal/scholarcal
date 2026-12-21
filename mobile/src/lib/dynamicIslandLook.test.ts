import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// IOS-015: Swift cannot be compiled in CI, so the island's look is held by a
// source contract, like the iOS look contract (IOS-014).
const root = join(__dirname, '..', '..', '..')
const widget = readFileSync(join(root, 'ios/App/NextEvent/NextEventWidget.swift'), 'utf8')
const attributes = readFileSync(join(root, 'ios/App/NextEvent/NextEventAttributes.swift'), 'utf8')
const plugin = readFileSync(join(root, 'ios/App/App/NextEventPlugin.swift'), 'utf8')
const card = readFileSync(join(root, 'ios/App/ReminderViews/EventCountdownCard.swift'), 'utf8')

describe('Dynamic Island look (IOS-015)', () => {
  it('TC-IOS015-02: the compact island is a progress ring around the event icon, beside the timer', () => {
    const compact = widget.slice(widget.indexOf('compactLeading:'), widget.indexOf('} minimal: {'))
    expect(compact).toContain('IslandRing(interval: interval, icon: look.icon')
    expect(compact).toContain('Text(timerInterval: interval, countsDown: true)')
    expect(widget).toMatch(/ProgressView\(timerInterval: interval, countsDown: false, label:[^\n]+\n\s+\.progressViewStyle\(\.circular\)/)
    // Reduce Motion drops the moving ring and keeps the icon.
    expect(widget).toMatch(/if !reduceMotion \{\s+ProgressView\(timerInterval: interval, countsDown: false, label:/)
  })

  it('TC-IOS015-03: the expanded island shows the title with when and where under it', () => {
    const bottom = widget.slice(widget.indexOf('DynamicIslandExpandedRegion(.bottom)'), widget.indexOf('compactLeading:'))
    expect(bottom).toContain('Text(look.title)')
    expect(bottom).toContain('Text(look.detail)')
    expect(bottom).toContain('IslandProgress(interval: interval, minimal: false)')
    expect(widget).toContain('if let ends = state.ends, ends > state.starts, Calendar.current.isDate(ends, inSameDayAs: state.starts)')
    expect(widget).toContain('state.place')
  })

  it('TC-IOS015-04: the new detail is optional, so a countdown a reminder push started still decodes', () => {
    expect(attributes).toContain('var ends: Date? = nil')
    expect(attributes).toContain('var place: String? = nil')
    expect(plugin).toContain('ends: ends, place: call.getString("place")')
    // Editing only the detail must not empty the ring: the origin is kept while the start is.
    expect(plugin).toContain('let origin = (running?.starts == date ? running?.pinnedAt : nil) ?? Date()')
  })

  it('TC-IOS015-05: the Lock Screen card shows the same time range and place when the countdown knows them', () => {
    expect(widget).toContain('ends: context.state.ends, place: context.state.place)')
    // The date stays for a countdown that is not today or that crosses midnight.
    expect(card).toContain('if let ends, ends > starts, Calendar.current.isDateInToday(starts), Calendar.current.isDate(ends, inSameDayAs: starts)')
    expect(card).toContain('.dateTime.month(.abbreviated).day().hour().minute()')
    expect(card).toContain('Text(placeLabel)')
    // Optional with defaults: the notification extension's card call is unchanged.
    expect(card).toContain('var ends: Date? = nil')
    expect(card).toContain('var place: String? = nil')
  })
})
