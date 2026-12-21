/**
 * The scheduling assistant's `assistant_message` field is free text the model
 * writes itself, and it is rendered as-is on every client — web, the Chrome
 * extension, and mobile. The web app is the only one of those that actually
 * renders a workflow/conflict card with "Schedule anyway" / "Skip this item"
 * / "Cancel workflow" buttons; on every other client, a message that narrates
 * those controls ("Use the workflow card to choose the alternative...") reads
 * as broken — an instruction for a button the user cannot see.
 *
 * This is a deterministic backstop, not a substitute for prompting the model
 * correctly: catch the exact leaked phrases and swap in a client-agnostic
 * fallback rather than trying to salvage the sentence around them.
 */

const UI_MECHANIC_LEAK_PATTERN = /\b(?:workflow card|the card(?:\s+to\b)?|proposal card|use the card|click the (?:button|card)|tap the (?:button|card)|cancel the workflow|skip this item)\b/i

export const DEFAULT_UI_LEAKAGE_FALLBACK = 'There’s a decision pending on this schedule — let me know how you’d like to proceed.'

export function stripUiMechanicLeakage(message: string, fallback: string = DEFAULT_UI_LEAKAGE_FALLBACK): string {
  return UI_MECHANIC_LEAK_PATTERN.test(message) ? fallback : message
}
