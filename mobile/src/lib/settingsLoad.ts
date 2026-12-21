/**
 * The two independent reads behind the Settings screen. Each one settles on
 * its own, so an integrations failure can no longer leave the push row stuck
 * on "checking" (NTF-010). If the settings read itself fails, notifyPush is
 * null and the screen keeps what it knew (see nextNotifyPush).
 */
export type SettingsLoadResult<Connection> = {
  timezone: string | null
  /** null when the settings read failed. */
  notifyPush: boolean | null
  /** null when the integrations read failed: keep what is on screen. */
  connections: Connection[] | null
  error: string | null
}

type FetchJson = <T>(path: string) => Promise<T>

const message = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback

export async function loadSettingsAndIntegrations<Connection>(fetchJson: FetchJson): Promise<SettingsLoadResult<Connection>> {
  const [settings, integrations] = await Promise.allSettled([
    fetchJson<{ settings: { timezone?: string; notify_push?: boolean } }>('/api/settings'),
    fetchJson<{ connections: Connection[] }>('/api/integrations/status'),
  ])
  const failure = settings.status === 'rejected' ? settings.reason : integrations.status === 'rejected' ? integrations.reason : null
  return {
    timezone: settings.status === 'fulfilled' ? settings.value.settings.timezone || null : null,
    notifyPush: settings.status === 'fulfilled' ? settings.value.settings.notify_push === true : null,
    connections: integrations.status === 'fulfilled' ? integrations.value.connections : null,
    error: failure === null ? null : message(failure, 'Unable to load settings.'),
  }
}

/**
 * notify_push after a load: a fresh value wins; after a failed read keep the
 * last known value (a successful enable must not flip back to Enable), and
 * with nothing known treat push as off so Enable stays available rather than
 * stuck on "checking".
 */
export function nextNotifyPush(current: boolean | null, loaded: boolean | null): boolean {
  return loaded ?? current ?? false
}
