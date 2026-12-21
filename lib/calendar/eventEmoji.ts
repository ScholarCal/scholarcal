/**
 * NTF-015: one deterministic keyword map for event theme emoji, used
 * by push reminders (both senders), the companion's reminder bubble and its
 * agenda. Defined in the Deno-shared push module so the reminders-dispatch edge
 * function can import it; re-exported here for the app.
 */
export {
  DEFAULT_EVENT_EMOJI,
  eventEmoji,
  reminderPushText,
  startsWithEmoji,
  withEventEmoji,
} from '../../supabase/functions/_shared/pushPresentation'
