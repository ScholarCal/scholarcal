import { beforeEach, describe, expect, it, vi } from 'vitest'

const parseWeeklyGridPdf = vi.hoisted(() => vi.fn())
vi.mock('./parseWeeklyGridPdf', () => ({ parseWeeklyGridPdf }))

import { parseScheduleSourcesWithAi } from './parseScheduleSources'

describe('schedule-source parser routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('uses the deterministic grid adapter without invoking OpenAI', async () => {
    parseWeeklyGridPdf.mockResolvedValue({
      matched: true,
      events: [{
        title: 'Calculus',
        day_of_week: 'Monday',
        start_time: '15:00',
        end_time: '16:00',
        location: null,
        notes: null,
      }],
      warnings: ['Times read from grid.'],
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const result = await parseScheduleSourcesWithAi([{
      kind: 'pdf',
      mimeType: 'application/pdf',
      filename: 'weekly-grid.pdf',
      base64: 'cGRm',
    }])

    expect(result.events).toEqual([expect.objectContaining({
      title: 'Calculus',
      day_of_week: 'Monday',
      start_time: '15:00',
      end_time: '16:00',
    })])
    expect(result.warnings).toEqual(['Times read from grid.'])
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it('deduplicates identical AI blocks when the generic fallback is used', async () => {
    parseWeeklyGridPdf.mockResolvedValue({ matched: false, events: [], warnings: [] })
    const previousKey = process.env.OPENAI_API_KEY
    process.env.OPENAI_API_KEY = 'test-key'
    const event = {
      title: 'Calculus',
      day_of_week: 'Monday',
      start_time: '15:00',
      end_time: '16:00',
      location: null,
      notes: null,
    }
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      output_text: JSON.stringify({ events: [event, event], warnings: [] }),
    })))

    try {
      const result = await parseScheduleSourcesWithAi([{
        kind: 'image',
        mimeType: 'image/png',
        filename: 'schedule.png',
        base64: 'aW1hZ2U=',
      }])
      expect(result.events).toHaveLength(1)
    } finally {
      fetchSpy.mockRestore()
      if (previousKey === undefined) delete process.env.OPENAI_API_KEY
      else process.env.OPENAI_API_KEY = previousKey
    }
  })
})
