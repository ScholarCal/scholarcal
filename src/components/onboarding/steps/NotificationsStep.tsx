'use client'

import { Bell, CalendarCheck, CheckCircle2, Clock } from 'lucide-react'
import { usePushNotifications } from '@/hooks/usePushNotifications'
import { WalkthroughCard, type ScreenStepProps } from '../WalkthroughCard'

/**
 * Ask for notification permission at a moment the person can see why: after
 * their calendars are in, so the reminders it enables are for real events.
 */
export function NotificationsStep({ nav }: ScreenStepProps) {
  const push = usePushNotifications()
  const granted = push.permission === 'granted' && push.subscribed
  const blocked = push.permission === 'denied'

  const allow = async () => {
    if (granted) {
      nav.complete()
      return
    }
    if (await push.enable()) nav.complete()
  }

  return (
    <WalkthroughCard
      nav={nav}
      icon={<Bell className="h-5 w-5" />}
      title="Turn on reminders"
      subtitle="So nothing slips past you. Your browser will ask once. Turn individual kinds off anytime in Settings → Notifications."
      primaryLabel={granted ? 'Continue' : 'Turn on reminders'}
      onPrimary={() => void allow()}
      // Blocked at the browser level: nothing this button can do, so Skip is the way on.
      primaryDisabled={blocked}
      primaryBusy={push.loading}
      skippable={!granted}
    >
      <ul className="space-y-2 text-sm">
        <li className="flex gap-2"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /> Reminders before events and deadlines</li>
        <li className="flex gap-2"><CalendarCheck className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /> Event invites and shared-calendar requests, so you can accept right away</li>
      </ul>
      {granted ? (
        <p className="mt-4 flex items-center gap-1.5 text-xs text-green-600 dark:text-green-400">
          <CheckCircle2 className="h-3.5 w-3.5" /> Notifications are on for this browser.
        </p>
      ) : blocked ? (
        <p className="mt-4 text-xs text-muted-foreground">
          Notifications are blocked for this site. To turn them on, open your browser&apos;s site settings, allow notifications, then reload.
        </p>
      ) : null}
    </WalkthroughCard>
  )
}
