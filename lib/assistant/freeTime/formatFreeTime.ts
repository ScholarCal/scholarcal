/**
 * Writes the owner's open time as the YOUR FREE WINDOWS section of the
 * assistant's context. Spec: MASTER_SPEC.md section 4.1, AST-015. Pure.
 */

import type { FreeTimeSection } from './types'

/** The section text, or '' when there is no open time to show. */
export function formatFreeTime(sections: readonly FreeTimeSection[]): string {
  if (sections.every((section) => section.windows.length === 0)) return ''
  const lines: string[] = [
    '━━━ YOUR FREE WINDOWS ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    'Open time on the user\'s calendar, already padded by their buffer preference — a time inside these windows is guaranteed not to abut another event. When they give no date/time, say they are unsure, or ask you to fit their schedule, choose concrete times inside these windows instead of asking.',
    'This is not a limit on how far ahead you can look. It lists the days nearest to now and every day or period the user named. For any other day, ask the user which day they mean; once they name it, its open time is listed here.',
    'These windows are for times YOU choose. A clock time the user states themselves is their decision: schedule it at that time even when it is outside these windows.',
  ]
  for (const section of sections) {
    lines.push('', `${section.label}:`)
    if (section.windows.length === 0) {
      lines.push('• no open time inside the user\'s scheduling hours.')
      continue
    }
    for (const window of section.windows) lines.push(`• ${window.display} (${window.minutes} min free)`)
    if (!section.complete) lines.push('• (more open time later in this period is not listed.)')
  }
  return `${lines.join('\n')}\n`
}
