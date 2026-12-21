/**
 * A confirmation retry must reuse the command that was attached to the
 * proposal. Generating a new command after a lost HTTP response would bypass
 * the server and provider idempotency keys and could create a duplicate event.
 */
export function pendingConfirmationCommandId(
  existing?: string | null,
  generate: () => string = () => crypto.randomUUID(),
): string {
  return existing || generate()
}
