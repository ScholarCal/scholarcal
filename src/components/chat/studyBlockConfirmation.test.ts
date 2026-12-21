import { describe, expect, it } from 'vitest'
import { buildStudyBlockConfirmationRequest } from './studyBlockConfirmation'

const block = {
  title: 'Study block 1 of 2',
  start_time_iso: '2026-07-25T17:00:00.000Z',
  end_time_iso: '2026-07-25T18:30:00.000Z',
  description: '90 min study block',
}

describe('study block confirmation request', () => {
  it('ACC-PLN-003: confirms a Canvas proposal through the linked task-block route', () => {
    expect(buildStudyBlockConfirmationRequest({
      ...block,
      task_id: '123e4567-e89b-42d3-a456-426614174000',
    })).toEqual({
      url: '/api/tasks/123e4567-e89b-42d3-a456-426614174000/schedule',
      payload: {
        start_time: block.start_time_iso,
        end_time: block.end_time_iso,
        tentative: false,
        idempotency_key: 'canvas-study:123e4567-e89b-42d3-a456-426614174000:2026-07-25T17:00:00.000Z',
      },
    })
  })

  it('keeps the existing manual study-plan confirmation contract unchanged', () => {
    expect(buildStudyBlockConfirmationRequest(block)).toEqual({
      url: '/api/assistant/confirm',
      payload: {
        intent: {
          action: 'create',
          event: {
            id: null,
            title: block.title,
            date: '2026-07-25',
            start_time: '17:00',
            end_time: '18:30',
            description: block.description,
            location: null,
            participants: [],
            tags: [],
          },
        },
      },
    })
  })
})
