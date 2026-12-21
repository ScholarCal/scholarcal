import { describe, expect, it } from 'vitest'
import {
  EMAIL_TASK_PRESETS,
  getEmailTaskRequest,
  summarizeRunResult,
} from './emailTaskPresets'

describe('emailTaskPresets', () => {
  it('maps preset ids to prompt and cleanup mode payloads', () => {
    expect(getEmailTaskRequest('archive_read')).toEqual({
      prompt: 'Clean inbox by archiving read mail',
      cleanup_mode: 'safe',
    })
    expect(getEmailTaskRequest('delete_junk')).toEqual({
      prompt: 'Delete junk and promotional emails',
      cleanup_mode: 'deep',
    })
    expect(EMAIL_TASK_PRESETS.find((preset) => preset.id === 'delete_junk')?.requiresConfirmation).toBe(true)
  })

  it('formats run result counts without safe/deep jargon', () => {
    expect(summarizeRunResult({ archived: 32, marked_read: 118, trashed: 0 })).toBe('archived 32 · marked read 118 · trashed 0')
    expect(summarizeRunResult({ affected: 0 })).toBe('No matching emails needed updates.')
  })
})
