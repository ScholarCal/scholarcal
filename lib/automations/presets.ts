import type { CreateAutomationInput } from './schema'

export type PresetKey =
  | 'daily_inbox_cleanup'
  | 'reply_drafting_queue_no_auto_send'
  | 'action_required_to_tasks_and_tentative_blocks'

export const PRESET_DEFINITIONS: Record<PresetKey, CreateAutomationInput> = {
  daily_inbox_cleanup: {
    name: 'Daily Inbox Cleanup',
    description: 'Archives and marks older inbox items, then fetches unresolved action-required messages for follow-up context.',
    source: 'template',
    trigger_type: 'schedule',
    trigger_config: {
      cron: '0 7 * * *',
      timezone: 'UTC',
    },
    workflow_spec: {
      steps: [
        {
          contract: 'inbox.clean',
          risk: 'LOW',
          confirm: false,
          payload: {
            max_items: 100,
            allowed_actions: ['archive', 'mark_read', 'label'],
          },
        },
        {
          contract: 'inbox.read',
          risk: 'LOW',
          confirm: false,
          payload: {
            category: 'action_required',
            is_read: false,
            limit: 20,
          },
        },
      ],
    },
  },

  reply_drafting_queue_no_auto_send: {
    name: 'Reply Drafting Queue (No Auto-Send)',
    description: 'Builds draft replies for unread action-required emails. Never auto-sends.',
    source: 'template',
    trigger_type: 'schedule',
    trigger_config: {
      cron: '*/30 * * * *',
      timezone: 'UTC',
    },
    workflow_spec: {
      steps: [
        {
          contract: 'email.reply',
          risk: 'HIGH',
          confirm: true,
          payload: {
            category: 'action_required',
            unread_only: true,
            limit: 10,
            send: false,
            instructions: 'Draft concise professional replies with clear next steps. Do not send.',
          },
        },
      ],
    },
  },

  action_required_to_tasks_and_tentative_blocks: {
    name: 'Action-Required Emails -> Tasks + Tentative Blocks',
    description: 'Creates tasks from unread action-required emails, then schedules tentative focus blocks.',
    source: 'template',
    trigger_type: 'schedule',
    trigger_config: {
      cron: '15 * * * *',
      timezone: 'UTC',
    },
    workflow_spec: {
      steps: [
        {
          contract: 'task.create',
          risk: 'LOW',
          confirm: false,
          payload: {
            from_category: 'action_required',
            max_items: 3,
            priority: 'high',
            status: 'ready',
          },
        },
        {
          contract: 'task.schedule_block',
          risk: 'MED',
          confirm: true,
          payload: {
            by_query: {
              status: 'ready',
              priority: 'high',
              limit: 3,
            },
            block_duration_minutes: 45,
            tentative: true,
          },
        },
      ],
    },
  },
}

export const DEFAULT_PRESET_ORDER: PresetKey[] = [
  'daily_inbox_cleanup',
  'reply_drafting_queue_no_auto_send',
  'action_required_to_tasks_and_tentative_blocks',
]
