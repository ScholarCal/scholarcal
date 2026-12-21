import { isVideoSummariesEnabled } from '@/lib/videos/featureFlags'

/**
 * One stop in the first-run intro.
 *
 * A step is data plus one predicate, so the order and availability of the intro
 * can be tested without rendering anything. The host decides *how* each kind is
 * presented; adding a stop means adding an entry to `WALKTHROUGH_STEPS`, not
 * editing the host.
 */

/**
 * What this browser can actually do. Built once at the edge (see
 * `detectWalkthroughEnvironment`) and passed in, so steps stay pure.
 */
export type WalkthroughEnvironment = {
  /** The Notifications API exists, so a permission prompt can be shown. */
  notificationsSupported: boolean
  /** The Contact Picker API exists (Android Chrome today). */
  contactPickerSupported: boolean
  /** Running inside the Capacitor shell rather than a browser. */
  isNative: boolean
  /**
   * Inbox limited beta (`capabilities.inboxBeta`, SEC-009). Inbox-dependent
   * stops (Email tasks) run only when this is true. Read from the server, so it
   * is unknown (treated as false) until /api/integrations/status answers.
   */
  inboxBeta?: boolean
  /** The video-summaries flag the navigation follows (`isVideoSummariesEnabled`). */
  videoSummaries?: boolean
}

export type WalkthroughStepKind =
  /** A centred card rendered by the intro itself. */
  | 'screen'
  /** Navigate to a page and highlight real UI there. */
  | 'spotlight'

/** Panels the intro may open so an anchor inside them is on screen. */
export type RevealablePanel = 'sidebar' | 'assistant' | 'schedule-uploads' | 'chat-history'

export type SpotlightAnchor = {
  /** Value of the `data-tour` attribute to highlight. */
  anchor: string
  title: string
  description: string
  side?: 'top' | 'right' | 'bottom' | 'left'
  /**
   * A panel that can be closed and must be opened before the anchor exists on
   * screen: the navigation sidebar (closed on phones), a collapsible sidebar
   * section, or the assistant (which people can hide).
   */
  container?: RevealablePanel
}

type StepBase = {
  id: string
  /** Short label for the progress header. */
  label: string
  isAvailable: (env: WalkthroughEnvironment) => boolean
}

export type ScreenStep = StepBase & { kind: 'screen' }

export type SpotlightStep = StepBase & {
  kind: 'spotlight'
  /** App route the anchors live on. */
  route: string
  anchors: SpotlightAnchor[]
  /**
   * Window event that means the person did what the step asks (sent a message,
   * imported a schedule). The step completes on it, so the final button reads
   * "Skip" rather than a Next that would look like it counted.
   */
  completesOn?: string
  /** Window event fired once the spotlight starts, e.g. to prefill the chat box. */
  onStart?: { event: string; detail?: unknown }
}

export type WalkthroughStep = ScreenStep | SpotlightStep

export const alwaysAvailable = (): boolean => true

/**
 * Read the capabilities of the current browser. Safe to call during SSR.
 * `inboxBeta` comes from the server, so callers that need it add it.
 */
export function detectWalkthroughEnvironment(): WalkthroughEnvironment {
  if (typeof window === 'undefined') {
    return { notificationsSupported: false, contactPickerSupported: false, isNative: false, videoSummaries: isVideoSummariesEnabled() }
  }
  const nav = navigator as Navigator & { contacts?: { select?: unknown } }
  const capacitor = (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  return {
    notificationsSupported: 'Notification' in window,
    contactPickerSupported: typeof nav.contacts?.select === 'function',
    isNative: Boolean(capacitor?.isNativePlatform?.()),
    videoSummaries: isVideoSummariesEnabled(),
  }
}
