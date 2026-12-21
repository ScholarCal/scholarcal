/**
 * Re-export of the one real toast store.
 *
 * This file used to be a second, complete copy of `src/hooks/use-toast` — same
 * reducer, same API, and its own private `listeners` array and `memoryState`.
 * Two modules, two stores, and `<Toaster/>` subscribes to only one of them
 * (`src/components/ui/toaster.tsx` imports from `../../hooks/use-toast`).
 *
 * Twenty-seven files import `toast` from here; exactly one imports it from
 * there. So almost every toast in the application was published into a store
 * that nothing rendered, and the failures they described were invisible. The
 * push-notification toggle is the clearest casualty: it reports precisely why
 * it could not enable push — permission denied, VAPID key missing, subscription
 * rejected — and the user only ever saw a switch that would not stay on.
 *
 * Kept as a re-export rather than deleted so the twenty-seven import paths stay
 * valid; the point is that there is now one store, not that the path moved.
 */

export { useToast, toast, reducer } from '@/hooks/use-toast'
export type { ToastActionElement, ToastProps } from '@/components/ui/toast'
