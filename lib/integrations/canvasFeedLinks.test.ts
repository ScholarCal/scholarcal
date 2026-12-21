import { describe, expect, it } from 'vitest'
import { canvasCalendarPageUrl, canvasDomainFromFeedUrl, checkCanvasFeedLink } from './canvasFeedLinks'

describe('canvasCalendarPageUrl', () => {
  it('TC-CVF-01: goes to the calendar from any Canvas address someone has handy', () => {
    for (const input of [
      'canvas.fau.edu',
      ' https://canvas.fau.edu ',
      'https://canvas.fau.edu/calendar#view_name=month&view_start=2026-09-15',
      'https://canvas.fau.edu/courses/12345',
    ]) {
      expect(canvasCalendarPageUrl(input)).toBe('https://canvas.fau.edu/calendar')
    }
    expect(canvasCalendarPageUrl('school.instructure.com')).toBe('https://school.instructure.com/calendar')
  })

  it('TC-CVF-02: refuses input that is not a school address', () => {
    for (const input of ['', 'canvas', 'my school', 'javascript:alert(1)', 'ftp://canvas.fau.edu']) {
      expect(canvasCalendarPageUrl(input)).toBeNull()
    }
  })
})

describe('checkCanvasFeedLink', () => {
  it('TC-CVF-03: accepts the Calendar Feed link, including webcal://', () => {
    const feed = 'https://canvas.fau.edu/feeds/calendars/user_AbC123.ics'
    expect(checkCanvasFeedLink(feed)).toEqual({ ok: true, url: feed })
    expect(checkCanvasFeedLink('webcal://canvas.fau.edu/feeds/calendars/user_AbC123.ics'))
      .toEqual({ ok: true, url: feed })
  })

  it('TC-CVF-04: names the common mistake of pasting the calendar page itself', () => {
    expect(checkCanvasFeedLink('https://canvas.fau.edu/calendar#view_name=month&view_start=2026-09-15'))
      .toEqual({ ok: false, reason: 'calendar_page' })
  })

  it('TC-CVF-05: rejects empty and non-URL input', () => {
    expect(checkCanvasFeedLink('   ')).toEqual({ ok: false, reason: 'empty' })
    expect(checkCanvasFeedLink('copy the link')).toEqual({ ok: false, reason: 'not_a_url' })
  })
})

describe('canvasDomainFromFeedUrl', () => {
  it('TC-CVF-06: recovers the school host from a saved Canvas feed', () => {
    expect(canvasDomainFromFeedUrl('https://canvas.fau.edu/feeds/calendars/user_AbC.ics')).toBe('canvas.fau.edu')
    expect(canvasDomainFromFeedUrl('webcal://school.instructure.com/feeds/calendars/user_x.ics')).toBe('school.instructure.com')
  })

  it('TC-CVF-07: ignores feeds that are not Canvas', () => {
    expect(canvasDomainFromFeedUrl('https://p1-caldav.icloud.com/published/2/abc')).toBeNull()
    expect(canvasDomainFromFeedUrl('not a url')).toBeNull()
    expect(canvasDomainFromFeedUrl(null)).toBeNull()
  })
})
