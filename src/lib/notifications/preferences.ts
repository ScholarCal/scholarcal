export type NotificationSoundVariant = 'default' | 'urgent'

const STORAGE_KEY = 'scholarcal.notificationPreferences.v1'

export type NotificationPreferences = {
  mutedUntil?: number
  soundEnabled: boolean
  soundVariant: NotificationSoundVariant
}

export const NOTIFICATION_PREFS_DEFAULTS: NotificationPreferences = {
  soundEnabled: true,
  soundVariant: 'default',
}

export function getNotificationPreferences(): NotificationPreferences {
  if (typeof window === 'undefined') return NOTIFICATION_PREFS_DEFAULTS
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return NOTIFICATION_PREFS_DEFAULTS
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>
    return {
      mutedUntil: typeof parsed.mutedUntil === 'number' ? parsed.mutedUntil : 0,
      soundEnabled: typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
      soundVariant: parsed.soundVariant === 'urgent' ? 'urgent' : 'default',
    }
  } catch {
    return NOTIFICATION_PREFS_DEFAULTS
  }
}

export function setNotificationPreferences(prefs: NotificationPreferences): void {
  if (typeof window === 'undefined') return
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)) } catch { /* Storage can be unavailable. */ }
  window.dispatchEvent(new Event('scholarcal:notification-preferences'))
}

export async function playNotificationSound(variant: NotificationSoundVariant): Promise<void> {
  if (typeof Audio === 'undefined') return
  const src = variant === 'urgent' ? '/sounds/notification-urgent.mp3' : '/sounds/notification-default.mp3'
  const audio = new Audio(src)
  audio.preload = 'auto'
  try {
    audio.currentTime = 0
    await audio.play()
  } catch {
    // ignored: browser may block autoplay until user interaction
  }
}

export function foregroundNotificationsMuted(prefs = getNotificationPreferences(), now = Date.now()): boolean {
  return (prefs.mutedUntil ?? 0) > now
}
