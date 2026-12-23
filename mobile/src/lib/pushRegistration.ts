/**
 * Device push-token registration shared by the explicit "Enable" flows and the
 * silent re-registration on launch/resume (NTF-010).
 *
 * Kept free of Capacitor imports so the scheduling rules can be tested in node;
 * native.ts wires in the real plugin calls.
 */

import { iosInstallation } from './iosInstallation'
export type NativePlatform = 'ios' | 'android' | string

export type PushSubscriptionUpsert = {
  channel: 'mobile_push'
  provider: 'apns' | 'fcm'
  token: string
  installation_id?: string
  device_label: string
}

/** The exact POST /api/notifications/subscriptions body for a native token. */
export function pushSubscriptionPayload(platform: NativePlatform, token: string): PushSubscriptionUpsert {
  return {
    channel: 'mobile_push',
    provider: platform === 'ios' ? 'apns' : 'fcm',
    ...(platform === 'ios' ? iosInstallation() : {}),
    token,
    device_label: `${platform} ScholarCal app`,
  }
}

export async function upsertPushSubscription(
  post: (path: string, body: unknown) => Promise<unknown>,
  platform: NativePlatform,
  token: string,
): Promise<void> {
  await post('/api/notifications/subscriptions', pushSubscriptionPayload(platform, token))
}

/**
 * NTF-022: this phone's push token and its release at sign-out.
 *
 * A signed-out phone gets no notifications. Sign-out tells the server to
 * forget this phone's token while the session still authenticates, and no
 * registration may land between that and the end of the session.
 */
export class DevicePushToken {
  private token: string | null = null
  private closed = false
  private readonly inFlight = new Set<Promise<unknown>>()

  /** False from the start of a sign-out until the next sign-in. */
  get accepting(): boolean { return !this.closed }

  /** The session ended without a sign-out here: refuse registrations until the next sign-in. */
  close() { this.closed = true; this.token = null }

  remember(token: string) { if (!this.closed) this.token = token }

  /**
   * Run a registration of `token`. Refused once a sign-out has started; one
   * already under way is waited for by `release`, so its row cannot land
   * after the release and bring the subscription back.
   */
  async register(token: string, upsert: (token: string) => Promise<void>): Promise<void> {
    if (this.closed) return
    // Known from the start: the release must cover a request that is still in the air.
    this.token = token
    const request = upsert(token)
    const settled = request.catch(() => undefined)
    this.inFlight.add(settled)
    try { await request } finally { this.inFlight.delete(settled) }
  }

  /**
   * A user signed in (or pressed Enable): registrations are welcome again.
   * True when a sign-out came before it, so the caller registers afresh.
   */
  reopen(): boolean {
    const afterSignOut = this.closed
    this.closed = false
    return afterSignOut
  }

  /**
   * Call BEFORE signing out. `lookUp` asks the OS for the token when this
   * launch never registered one (it must not prompt). Never throws: a failed
   * release must not keep the user signed in.
   */
  async release(remove: (path: string, body: unknown) => Promise<unknown>, lookUp: () => Promise<string | null>): Promise<'released' | 'nothing' | 'failed'> {
    this.closed = true
    // Registrations already sent finish first; none can start any more.
    await Promise.all([...this.inFlight])
    const token = this.token ?? await lookUp().catch(() => null)
    this.token = null
    if (!token) return 'nothing'
    // One quick retry: a release that never lands leaves this account's notifications on the phone.
    for (let attempt = 0; attempt < 2; attempt++) {
      try { await remove('/api/notifications/subscriptions', { token }); return 'released' } catch { /* retry once */ }
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1_000))
    }
    return 'failed'
  }
}

/** Re-registration on resume only after this long since the last attempt. */
export const PUSH_REREGISTER_RESUME_INTERVAL_MS = 12 * 60 * 60 * 1000

export type SilentPushReregistrationDeps = {
  /** Current permission without prompting (PushNotifications.checkPermissions). */
  checkPermission: () => Promise<string>
  /** Signed-in user id, or null when signed out. */
  currentUserId: () => Promise<string | null>
  /** Obtain the device token via PushNotifications.register() — never prompts. */
  obtainToken: () => Promise<string>
  /** Upsert the token on the server. */
  upsert: (token: string) => Promise<void>
  now?: () => number
  log?: (message: string, detail?: unknown) => void
}

export type SilentRegistrationOutcome =
  | 'registered'
  | 'skipped:debounced'
  | 'skipped:in-flight'
  | 'skipped:signed-out'
  | 'skipped:not-granted'
  | 'failed'

/**
 * Keeps the server's copy of this device's push token current without ever
 * prompting. APNs/FCM tokens rotate, reinstalls and new phones get new ones,
 * and the server retires dead tokens (NTF-011); re-registering on launch is
 * what brings a device back.
 *
 * Debounce: at most once per launch (per signed-in user), plus on resume when
 * more than 12 h have passed since the last attempt. Errors are logged and
 * swallowed — this must never surface to the user or break launch.
 */
export class SilentPushReregistration {
  private lastAttemptAt: number | null = null
  private lastUserId: string | null = null
  private inFlight: Promise<SilentRegistrationOutcome> | null = null

  constructor(private readonly deps: SilentPushReregistrationDeps) {}

  /** Call once the app has launched and a user is signed in. */
  onLaunch(): Promise<SilentRegistrationOutcome> {
    return this.run('launch')
  }

  /** Call when the app returns to the foreground. */
  onResume(): Promise<SilentRegistrationOutcome> {
    return this.run('resume')
  }

  /**
   * NTF-018: the user pressed "Send test". Refresh this device's token first,
   * ignoring the debounce, so the test never goes to a token a new build or a
   * restore has replaced. Still never prompts.
   */
  beforeTest(): Promise<SilentRegistrationOutcome> {
    return this.run('test')
  }

  /**
   * NTF-022: sign-out released this phone's token, so the next sign-in must
   * register again, even for the same account within the same launch.
   */
  forget() {
    this.lastAttemptAt = null
    this.lastUserId = null
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private log(message: string, detail?: unknown) {
    ;(this.deps.log ?? ((m: string, d?: unknown) => console.warn(m, d)))(message, detail)
  }

  private run(trigger: 'launch' | 'resume' | 'test'): Promise<SilentRegistrationOutcome> {
    // A test waits for a registration already under way instead of racing it.
    if (this.inFlight) return trigger === 'test' ? this.inFlight : Promise.resolve('skipped:in-flight')
    const attempt = this.attempt(trigger).finally(() => { this.inFlight = null })
    this.inFlight = attempt
    return attempt
  }

  private async attempt(trigger: 'launch' | 'resume' | 'test'): Promise<SilentRegistrationOutcome> {
    try {
      const userId = await this.deps.currentUserId()
      if (!userId) return 'skipped:signed-out'

      const sameUser = userId === this.lastUserId
      if (trigger !== 'test' && sameUser && this.lastAttemptAt !== null) {
        // Launch: once per launch. Resume: only after the 12 h interval.
        if (trigger === 'launch') return 'skipped:debounced'
        if (this.now() - this.lastAttemptAt < PUSH_REREGISTER_RESUME_INTERVAL_MS) return 'skipped:debounced'
      }

      // Never prompt here: only a permission the user already granted counts.
      const permission = await this.deps.checkPermission()
      if (permission !== 'granted') return 'skipped:not-granted'

      this.lastUserId = userId
      this.lastAttemptAt = this.now()
      const token = await this.deps.obtainToken()
      await this.deps.upsert(token)
      return 'registered'
    } catch (error) {
      this.log('[mobile/push] silent re-registration failed', error instanceof Error ? error.message : error)
      return 'failed'
    }
  }
}
