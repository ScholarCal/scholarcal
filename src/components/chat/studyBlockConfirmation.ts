import type { ProposedBlock } from '@/lib/planning/studyPlanner'

export type ConfirmableStudyBlock = ProposedBlock & {
  task_id?: string
  estimated_hours?: number
  estimate_assumption?: string
}

export function buildStudyBlockConfirmationRequest(block: ConfirmableStudyBlock) {
  if (block.task_id) {
    return {
      url: `/api/tasks/${encodeURIComponent(block.task_id)}/schedule`,
      payload: {
        start_time: block.start_time_iso,
        end_time: block.end_time_iso,
        tentative: false,
        idempotency_key: `canvas-study:${block.task_id}:${block.start_time_iso}`,
      },
    }
  }

  return {
    url: '/api/assistant/confirm',
    payload: {
      intent: {
        action: 'create' as const,
        event: {
          id: null,
          title: block.title,
          date: block.start_time_iso.slice(0, 10),
          start_time: block.start_time_iso.slice(11, 16),
          end_time: block.end_time_iso.slice(11, 16),
          description: block.description,
          location: null,
          participants: [] as string[],
          tags: [] as string[],
        },
      },
    },
  }
}
