export type IntegrationConnectionStatus = 'active' | 'expired' | 'revoked' | null

/**
 * Expired OAuth connections remain visible so the user gets a recovery action
 * instead of a misleading fresh-connect state.
 */
export function integrationConnectionActionLabel(
  status: IntegrationConnectionStatus | undefined,
): 'Connect' | 'Reconnect' {
  return status === 'expired' ? 'Reconnect' : 'Connect'
}

// Allow a full retry cycle after a missed half-hour run.
export function needsAttention(status?: string | null, lastSync?: string | null) {
  return status !== 'active' || !lastSync || !(Date.parse(lastSync) >= Date.now() - 60 * 60_000)
}
