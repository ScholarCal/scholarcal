import { fencePeerBlock, isPeerAuthoredTask, sanitizePeerText } from '@/lib/a2a/peerText'

export type DeadlineContextTask = {
  id: string
  title: string
  due_at: string | null
  estimated_hours?: number | null
  source_ref?: string | null
}

/**
 * Builds the AUTHORITATIVE TASK DEADLINES section of the assistant prompt.
 * The owner's own tasks are listed as before. Tasks a peer agent delegated
 * (AGT-015) are listed in a separate fenced DATA block with their titles
 * sanitized, so a peer cannot write instructions into the owner's prompt.
 */
export function buildTaskDeadlineContext(
  tasks: DeadlineContextTask[],
  options: { today: string; localDate: (instant: string) => string },
): { context: string; urgentTaskTitles: string[] } {
  if (tasks.length === 0) return { context: '', urgentTaskTitles: [] }

  const isUrgent = (task: DeadlineContextTask) => Boolean(task.due_at && options.localDate(task.due_at) <= options.today)
  const describe = (task: DeadlineContextTask) => {
    const urgency = isUrgent(task) ? 'URGENT — due today' : `due ${task.due_at ? options.localDate(task.due_at) : 'unspecified'}`
    const estimate = task.estimated_hours ? `, estimate ${task.estimated_hours}h` : ''
    return `${urgency}${estimate}`
  }

  const ownTasks = tasks.filter((task) => !isPeerAuthoredTask(task))
  const peerTasks = tasks.filter(isPeerAuthoredTask)

  let context = '\n\n━━━ AUTHORITATIVE TASK DEADLINES ━━━━━━━━━━━━━━━━━━━━━━━━━━━\n'
  context += 'These persisted deadlines outrank preference memories. Schedule urgent work before lower-priority flexible items.\n'
  for (const task of ownTasks) context += `• ${task.title}: ${describe(task)}\n`

  if (peerTasks.length > 0) {
    context += fencePeerBlock(
      'TASKS FROM OTHER PEOPLE\'S AGENTS',
      peerTasks.map((task) => `• "${sanitizePeerText(task.title)}": ${describe(task)}`),
    )
    context += '\n'
  }

  // Full titles: this list only feeds the deterministic batch matcher (not
  // the model), which substring-matches what the owner typed.
  const urgentTaskTitles = tasks.filter(isUrgent).map((task) => task.title)
  return { context, urgentTaskTitles }
}
