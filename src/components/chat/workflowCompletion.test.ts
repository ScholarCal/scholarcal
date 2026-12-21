import { describe, expect, it } from 'vitest'
import { buildWorkflowCompletionMessage } from './workflowCompletion'

describe('workflow completion copy', () => {
  it('summarizes created appointments with names, time range, and a reminder offer', () => {
    const message = buildWorkflowCompletionMessage({
      steps: [
        {
          action: 'create_event',
          status: 'completed',
          params: { title: 'Pressure Washing for Yaniv', date: '2026-07-26', start_time: '10:30', end_time: '11:30' },
        },
        {
          action: 'create_event',
          status: 'completed',
          params: { title: 'Grill Cleaning for Yaniv', date: '2026-07-26', start_time: '11:30', end_time: '12:30' },
        },
        {
          action: 'create_event',
          status: 'completed',
          params: { title: 'Screen Repair for Yaniv', date: '2026-07-26', start_time: '12:30', end_time: '13:30' },
        },
      ],
    })

    expect(message).toBe('Done — I scheduled Pressure Washing, Grill Cleaning, and Screen Repair for Yaniv on Sunday, July 26 from 10:30 AM to 1:30 PM. Would you like a reminder?')
  })

  it('describes an inclusive multi-day all-day event as a date range', () => {
    const message = buildWorkflowCompletionMessage({
      steps: [{
        action: 'create_event',
        status: 'completed',
        params: {
          title: 'Jamaica Trip',
          date: '2026-07-21',
          end_date: '2026-08-20',
          all_day: true,
          reminder_minutes: [1440],
        },
      }],
    })

    expect(message).toBe('Done — I scheduled Jamaica Trip from Tuesday, July 21 through Thursday, August 20.')
  })
})
