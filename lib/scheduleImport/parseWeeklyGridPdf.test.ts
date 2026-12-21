import { describe, expect, it } from 'vitest'
import { parseWeeklyGridTextItems, type WeeklyGridTextItem } from './parseWeeklyGridPdf'

function item(str: string, x: number, y: number, width = 40, height = 5): WeeklyGridTextItem {
  return { str, x, y, width, height }
}

const GRID: WeeklyGridTextItem[] = [
  item('Class Schedule for Fall 2026', 40, 652, 82, 6),
  item('Sunday', 105, 641, 22, 6),
  item('Monday', 193, 641, 23, 6),
  item('Tuesday', 270, 641, 24, 6),
  item('Wednesday', 344, 641, 33, 6),
  item('Thursday', 425, 641, 27, 6),
  item('Friday', 510, 641, 18, 6),
  item('11am', 50, 620, 15, 6),
  item('12pm', 50, 599, 15, 6),
  item('1pm', 53, 578, 12, 6),
  item('2pm', 53, 557, 12, 6),
  item('3pm', 53, 536, 12, 6),
  item('4pm', 53, 515, 12, 6),
  item('5pm', 53, 494, 12, 6),
  item('Introduction to Web', 172, 622, 43, 5),
  item('Programmin', 165, 616, 27, 5),
  item('Methods of Calculus', 172, 538, 45, 5),
  item('Data Strc Algrthm Anlys Python', 328, 517, 69, 5),
  item('Methods of Calculus', 328, 538, 45, 5),
  item('Intro Data Science Analytics', 406, 517, 62, 5),
  item('Data Strc Algrthm Anlys Python', 406, 559, 69, 5),
  item('Data Strc Algrthm Anlys Python', 484, 517, 69, 5),
  item('Methods of Calculus', 484, 538, 45, 5),
]

describe('weekly-grid PDF parser', () => {
  it('maps only visibly occupied weekday cells and never invents pattern counterparts', () => {
    const parsed = parseWeeklyGridTextItems(GRID)

    expect(parsed.matched).toBe(true)
    expect(parsed.events).toHaveLength(8)
    expect(parsed.events).not.toContainEqual(expect.objectContaining({ day_of_week: 'Tuesday' }))
    expect(parsed.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: 'Introduction to Web Programming', day_of_week: 'Monday', start_time: '11:00', end_time: '12:00' }),
      expect.objectContaining({ title: 'Methods of Calculus', day_of_week: 'Monday', start_time: '15:00', end_time: '16:00' }),
      expect.objectContaining({ title: 'Data Structures Algorithm Analysis Python', day_of_week: 'Wednesday', start_time: '16:00', end_time: '17:00' }),
      expect.objectContaining({ title: 'Data Structures Algorithm Analysis Python', day_of_week: 'Thursday', start_time: '14:00', end_time: '15:00' }),
      expect.objectContaining({ title: 'Intro Data Science Analytics', day_of_week: 'Thursday', start_time: '16:00', end_time: '17:00' }),
      expect.objectContaining({ title: 'Data Structures Algorithm Analysis Python', day_of_week: 'Friday', start_time: '16:00', end_time: '17:00' }),
    ]))
  })

  it('declines non-grid documents so the generic AI adapter can handle them', () => {
    expect(parseWeeklyGridTextItems([
      item('Monday planning notes', 100, 100),
      item('Call at 11am', 100, 80),
    ])).toEqual({ matched: false, events: [], warnings: [] })
  })
})
