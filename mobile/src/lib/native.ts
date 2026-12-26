import { contractLink, contractTap, holdContract } from './contracts'
import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import { Keyboard } from '@capacitor/keyboard'
import { PushNotifications } from '@capacitor/push-notifications'
import { Share } from '@capacitor/share'
import { SplashScreen } from '@capacitor/splash-screen'
import type { CalendarEvent, DeepLinkTarget } from '../types'
import { completeAuthCallback, isAuthCallbackUrl, supabase } from './auth'
import { completeWalletReturn, isWalletReturnUrl } from './walletSignIn'
import { apiJson, patchJson, postJson } from './api'
import { APPROVAL_TAP_EVENT, approvalTapFromLink, approvalTapFromPush, holdApprovalTap } from './approvals'
import { deepLinkFromPushData, parseDeepLink, pushDetail } from './deepLinks'
import { proposalTap } from './proposals'
import { invitationTap } from '../../../lib/requests/notificationInvitation'
import { invitationDestination } from './invitationDestination'
import { DevicePushToken, SilentPushReregistration, upsertPushSubscription } from './pushRegistration'
import { toPushPermission, type PushPermission } from './pushSettingState'

export const isNative = Capacitor.isNativePlatform()

export async function initializeNative(onDeepLink: (target: DeepLinkTarget) => void, onAuthError: (message: string) => void) {
  if (!isNative) return () => undefined

  // capacitor.config.ts owns status-bar appearance and edge-to-edge layout.
  // A runtime overlay:false adds a black native view above WKWebView and
  // defeats the calendar's safe-area CSS, even when the config enables overlay.

  // Every listener registration below is awaited, and the splash only hides
  // after the last one. A single rejection therefore used to leave the app
  // frozen on the splash forever, with no timeout and nothing to press — so the
  // splash is dismissed on a failure path too, further down.
  // WAL-003: Phantom answers a wallet sign-in on scholarcal://wallet/phantom/*.
  const walletReturn = async (url: string) => {
    try {
      await completeWalletReturn(url)
    } catch (error) {
      onAuthError(error instanceof Error ? error.message : 'Wallet sign-in failed.')
    }
  }
  const urlListener = await App.addListener('appUrlOpen', async ({ url }) => {
    if (isWalletReturnUrl(url)) { await walletReturn(url); return }
    if (isAuthCallbackUrl(url)) {
      try {
        await completeAuthCallback(url)
      } catch (error) {
        onAuthError(error instanceof Error ? error.message : 'Sign-in failed.')
      }
      return
    }
    await Browser.close().catch(() => undefined)
    // DEV-043: a button on an approval's Live Activity opens that request.
    const contract = contractLink(url)
    if (contract) { holdContract(contract); return }
    const approval = approvalTapFromLink(url)
    if (approval) { holdApprovalTap(approval); window.dispatchEvent(new Event(APPROVAL_TAP_EVENT)); return }
    const target = parseDeepLink(url)
    if (target) onDeepLink(target)
  })

  const backListener = await App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) window.history.back()
    else void App.minimizeApp()
  })

  const pushListener = await PushNotifications.addListener('pushNotificationActionPerformed', ({ actionId, notification }) => {
    if (actionId === 'dismiss') return
    const data = notification.data as Record<string, unknown> | undefined
    // DEV-036: Approve / Decline on an agent's request. ApprovalPrompt sends
    // the answer, or shows the question when the notification itself was tapped.
    const contract = contractTap(actionId, data)
    if (contract) { holdContract(contract); return }
    const approval = approvalTapFromPush(actionId, data)
    if (approval) { holdApprovalTap(approval); window.dispatchEvent(new Event(APPROVAL_TAP_EVENT)); return }
    const proposal = proposalTap(actionId, data)
    if (proposal) { onDeepLink({ tab: 'contacts', entityId: proposal.id, proposal }); return }
    const invitation = invitationTap(actionId, data)
    if (invitation) { onDeepLink(invitationDestination(invitation)); return }
    const target = deepLinkFromPushData(data)
    if (target && (target.action === 'agent-job' || (target.tab === 'contacts' && target.entityId && (data?.agent_message_id || (data?.data as Record<string, unknown> | undefined)?.agent_message_id)))) onDeepLink(target)
    else onDeepLink({ ...(target ?? { tab: 'calendar' }), push: pushDetail(notification) })
  })

  const receivedListener = await PushNotifications.addListener('pushNotificationReceived', () => {
    window.dispatchEvent(new Event('scholarcal:notifications-changed'))
  })
  const activeListener = await App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) {
      window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('scholarcal:notifications-changed'))
      // NTF-010: refresh this device's push token (debounced to 12 h on resume).
      void pushReregistration.onResume()
    }
  })

  // IOS-010: a cold start from a Control Center control or App Shortcut
  // (scholarcal://record, scholarcal://assistant, ...) arrives as the launch
  // URL, before the appUrlOpen listener existed.
  const launch = await App.getLaunchUrl().catch(() => undefined)
  if (launch?.url && isWalletReturnUrl(launch.url)) void walletReturn(launch.url)
  else if (launch?.url && !isAuthCallbackUrl(launch.url)) {
    const contract = contractLink(launch.url)
    if (contract) holdContract(contract)
    const approval = approvalTapFromLink(launch.url)
    if (approval) holdApprovalTap(approval)
    const target = approval || contract ? null : parseDeepLink(launch.url)
    if (target) onDeepLink(target)
  }

  await SplashScreen.hide({ fadeOutDuration: 250 }).catch(() => undefined)
  return () => {
    void urlListener.remove()
    void backListener.remove()
    void pushListener.remove()
    void receivedListener.remove()
    void activeListener.remove()
  }
}

async function ensureAndroidChannels() {
  if (Capacitor.getPlatform() !== 'android') return
  for (const [id, name] of [['scholarcal-reminders', 'Event reminders'], ['scholarcal-invitations', 'Invitations and updates']]) {
    await PushNotifications.createChannel({ id, name, importance: 4, visibility: 0, sound: 'default', vibration: true })
  }
}

/**
 * Ask the OS for this device's push token. Assumes permission is already
 * granted; PushNotifications.register() never shows a prompt.
 */
function obtainPushToken(): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false
    const timeout = setTimeout(() => { settled = true; cleanup(); reject(new Error('Push registration timed out. Check your connection and try again.')) }, 20_000)
    let registration: Awaited<ReturnType<typeof PushNotifications.addListener>> | undefined
    let failure: Awaited<ReturnType<typeof PushNotifications.addListener>> | undefined
    const cleanup = () => {
      clearTimeout(timeout)
      void registration?.remove()
      void failure?.remove()
    }

    Promise.all([
      PushNotifications.addListener('registration', ({ value }) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(value)
      }),
      PushNotifications.addListener('registrationError', (error) => {
        if (settled) return
        settled = true
        cleanup()
        reject(new Error(error.error))
      }),
    ]).then(([registered, failed]) => {
      registration = registered
      failure = failed
      if (settled) { cleanup(); return }
      return PushNotifications.register()
    }).catch((error) => {
      settled = true
      cleanup()
      reject(error)
    })
  })
}

const devicePush = new DevicePushToken()

async function upsertDeviceToken(token: string) {
  // NTF-022: nothing registers once a sign-out has started, and a sign-out
  // waits for a registration that is already on its way.
  await devicePush.register(token, (value) => upsertPushSubscription((path, body) => postJson(path, body), Capacitor.getPlatform(), value))
}

/**
 * NTF-022: call BEFORE signing out. The server forgets this phone's push
 * token, so the account's notifications stop reaching a signed-out phone.
 */
export async function releaseDevicePush() {
  if (!isNative) return
  await devicePush.release(
    (path, body) => apiJson(path, { method: 'DELETE', body: JSON.stringify(body) }),
    // Not registered during this launch: ask the OS, but only if it will not prompt.
    // Bounded, so an offline phone still signs out promptly.
    async () => (await PushNotifications.checkPermissions()).receive === 'granted'
      ? Promise.race([obtainPushToken(), new Promise<null>((resolve) => setTimeout(() => resolve(null), 3_000))])
      : null,
  )
  // The same account signing back in must register again.
  pushReregistration.forget()
  // NTF-026: offline, the server never heard the release. Stop delivery on the phone too.
  await stopPushDelivery()
}

/** Ask the OS to stop delivering pushes to this app; the next sign-in registers again. Never throws. */
async function stopPushDelivery() {
  await PushNotifications.unregister().catch(() => undefined)
}

/**
 * NTF-026: call whenever the app has decided no one is signed in. A session
 * that was revoked or expired cannot authenticate a release, so the phone
 * itself stops receiving and clears what it shows. Never call this while a
 * stored session is only waiting for the network (IOS-017).
 */
export async function silenceSignedOutPhone() {
  if (!isNative) return
  devicePush.close()
  pushReregistration.forget()
  await stopPushDelivery()
  await clearDeliveredNotifications()
}

/**
 * NTF-023: call on an explicit sign-out or account deletion. Reminders this
 * account already delivered stay in Notification Center otherwise, so the
 * signed-out phone keeps showing the account's notifications. Never throws.
 */
export async function clearDeliveredNotifications() {
  if (!isNative) return
  await PushNotifications.removeAllDeliveredNotifications().catch(() => undefined)
}

export async function enableDeviceReminders() {
  await registerNativePush()
  const { settings } = await apiJson<{ settings: { default_reminder_minutes: number[] } }>('/api/settings')
  const existing = settings.default_reminder_minutes
  await patchJson('/api/settings', existing.length ? { notify_push: true } :
    { notify_push: true, default_reminder_minutes: [15] })
  return existing.length ? 'Your saved reminder times are active.' : 'Reminders are set for 15 minutes beforehand.'
}

/** Explicit, user-initiated enable (Onboarding, Settings). May prompt. */
export async function registerNativePush() {
  if (!isNative) throw new Error('Push notifications are available in the installed mobile app.')
  const permission = await PushNotifications.requestPermissions()
  if (permission.receive !== 'granted') throw new Error('Notification permission was not granted.')
  devicePush.reopen()

  await ensureAndroidChannels()
  const token = await obtainPushToken()
  await upsertDeviceToken(token)
}

/**
 * Current OS notification permission for the Settings row. Never prompts.
 * Off-device (web preview) there is no permission to read.
 */
export async function checkNativePushPermission(): Promise<PushPermission> {
  if (!isNative) return 'unavailable'
  try {
    return toPushPermission((await PushNotifications.checkPermissions()).receive)
  } catch {
    return 'prompt'
  }
}

/**
 * NTF-010: silent re-registration. Never prompts; only acts when permission
 * is already granted and a user is signed in. Errors are logged, not thrown.
 */
export const pushReregistration = new SilentPushReregistration({
  checkPermission: async () => (await PushNotifications.checkPermissions()).receive,
  currentUserId: async () => {
    if (!isNative) return null
    const { data } = await supabase.auth.getSession()
    return data.session?.user?.id ?? null
  },
  obtainToken: async () => {
    await ensureAndroidChannels()
    return obtainPushToken()
  },
  upsert: upsertDeviceToken,
})

/** NTF-018: refresh this device's token before a test push. Never throws. */
export async function refreshPushTokenForTest() {
  if (!isNative) return
  await pushReregistration.beforeTest()
}

/** Call on app launch once a user is signed in (App.tsx). */
export function reregisterPushOnLaunch() {
  if (!isNative) return
  // NTF-022: after a sign-out this phone has no subscription, whatever an
  // attempt made while signing out recorded. Register afresh.
  if (devicePush.reopen()) pushReregistration.forget()
  void pushReregistration.onLaunch()
}

/**
 * Release the on-screen keyboard before a sheet goes away.
 *
 * `capacitor.config.ts` runs the keyboard with `resize: 'native'`, so iOS
 * resizes the WKWebView's own frame while the keyboard is up. If the focused
 * input is torn out of the DOM before that resize is undone, the frame and its
 * hit-testing can be left offset — the page looks correct but taps land
 * nowhere, which is why a cancelled event left the next event's title field
 * untypeable until the app was relaunched.
 *
 * Blur first so iOS runs its normal hide sequence with the element still
 * present, then ask the plugin to hide as a backstop for the programmatic
 * closes (a successful save) where nothing was focused.
 */
export async function dismissKeyboard() {
  const active = document.activeElement
  if (active instanceof HTMLElement) active.blur()
  if (!isNative) return
  await Keyboard.hide().catch(() => undefined)
}

export async function shareEvent(event: CalendarEvent, url: string) {
  const start = new Date(event.start_time).toLocaleString()
  const end = new Date(event.end_time).toLocaleString()
  const location = event.location ? `\nLocation: ${event.location}` : ''
  const text = `${event.title}\n${start} – ${end}${location}`
  if (isNative) await Share.share({ title: event.title, text, url, dialogTitle: 'Share event' })
  else if (navigator.share) await navigator.share({ title: event.title, text, url })
  else await navigator.clipboard.writeText(`${text}\n${url}`)
}
