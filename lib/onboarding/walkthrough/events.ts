/**
 * Window events between the intro and the assistant.
 *
 * The chat panel is mounted in different places (the dashboard dock, the
 * floating widget), and the intro must not import it. A window event is the
 * existing seam for that. See `assistantThreadSelected` in AIChat.
 */

/** detail: { message: string | null }. null clears the greeting. */
export const WALKTHROUGH_GREETING_EVENT = 'scholarcal:walkthrough-greeting'
/** detail: { message: string }. Puts text in the chat box without sending it. */
export const ASSISTANT_PREFILL_EVENT = 'scholarcal:assistant-prefill'
/** detail: { panel: RevealablePanel }. Asks whoever owns that panel to open it. */
export const WALKTHROUGH_REVEAL_EVENT = 'scholarcal:walkthrough-reveal'
/** Fired by the sidebar after a schedule file imports successfully. */
export const SCHEDULE_IMPORTED_EVENT = 'scholarcal:schedule-imported'
/** Fired by the chat after the user sends a message. */
export const ASSISTANT_MESSAGE_SENT_EVENT = 'scholarcal:assistant-message-sent'

/** No detail. Asks the app shell to run the feature tour (FEATURE_TOUR_STEPS). */
export const FEATURE_TOUR_START_EVENT = 'scholarcal:feature-tour-start'
/** No detail. Asks the app shell to go to the dashboard and open the schedule upload panel. */
export const OPEN_SCHEDULE_UPLOAD_EVENT = 'scholarcal:open-schedule-upload'
/** No detail. Something the Getting started checklist reads has changed; reload it. */
export const GETTING_STARTED_CHANGED_EVENT = 'scholarcal:getting-started-changed'

export const FIRST_REQUEST_EXAMPLE = 'Schedule a 1-hour study session tomorrow afternoon'

export const AGENT_GREETING =
  "Hi, I'm your ScholarCal agent. You can ask me to schedule events, draft emails, or set reminders for things on your calendar. Try me whenever you're ready."

export function dispatchWalkthroughEvent(name: string, detail?: unknown): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(name, { detail }))
}
