export const NAVIGATION_OPEN_EVENT = 'scholarcal:navigation-open'

type NavigationEventTarget = Pick<EventTarget, 'addEventListener' | 'removeEventListener' | 'dispatchEvent'>

function browserEventTarget(): NavigationEventTarget {
  return window
}

/**
 * Tell floating surfaces that the primary app navigation is opening.
 *
 * The dashboard assistant and the cross-page floating assistant have separate
 * state owners, so this small event boundary keeps the shell from reaching
 * into either component while still preventing overlapping mobile controls.
 */
export function announceNavigationOpen(target: NavigationEventTarget = browserEventTarget()): void {
  target.dispatchEvent(new Event(NAVIGATION_OPEN_EVENT))
}

export function subscribeToNavigationOpen(
  listener: () => void,
  target: NavigationEventTarget = browserEventTarget(),
): () => void {
  const eventListener = () => listener()
  target.addEventListener(NAVIGATION_OPEN_EVENT, eventListener)
  return () => target.removeEventListener(NAVIGATION_OPEN_EVENT, eventListener)
}
