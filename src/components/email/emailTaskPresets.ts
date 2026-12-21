export type CleanupMode = 'safe' | 'deep'

export type EmailTaskPresetId = 'archive_read' | 'mark_read' | 'delete_junk'

export type EmailTaskPreset = {
  id: EmailTaskPresetId
  label: string
  prompt: string
  cleanup_mode: CleanupMode
  requiresConfirmation?: boolean
}

export const EMAIL_TASK_PRESETS: EmailTaskPreset[] = [
  {
    id: 'archive_read',
    label: 'Clean inbox (archive read mail)',
    prompt: 'Clean inbox by archiving read mail',
    cleanup_mode: 'safe',
  },
  {
    id: 'mark_read',
    label: 'Mark everything as read',
    prompt: 'Mark all inbox email as read',
    cleanup_mode: 'safe',
  },
  {
    id: 'delete_junk',
    label: 'Delete junk & promotions',
    prompt: 'Delete junk and promotional emails',
    cleanup_mode: 'deep',
    requiresConfirmation: true,
  },
]

export function getEmailTaskRequest(id: EmailTaskPresetId): { prompt: string; cleanup_mode: CleanupMode } {
  const preset = EMAIL_TASK_PRESETS.find((candidate) => candidate.id === id)
  if (!preset) throw new Error(`Unknown email task preset: ${id}`)
  return { prompt: preset.prompt, cleanup_mode: preset.cleanup_mode }
}

export type RunSummaryCounts = {
  affected?: number
  archived?: number
  marked_read?: number
  trashed?: number
}

export function summarizeRunResult(counts: RunSummaryCounts): string {
  const affected = Number(counts.affected ?? 0)
  const archived = Number(counts.archived ?? 0)
  const markedRead = Number(counts.marked_read ?? 0)
  const trashed = Number(counts.trashed ?? 0)

  if (affected === 0 && archived === 0 && markedRead === 0 && trashed === 0) {
    return 'No matching emails needed updates.'
  }

  return `archived ${archived} · marked read ${markedRead} · trashed ${trashed}`
}
