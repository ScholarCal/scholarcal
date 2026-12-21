import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { dismissKeyboard } from '../lib/native'
import { modalDepth } from '../lib/modalDepth'
import { setNativeTabBarVisible } from '../lib/nativeTabBar'

/**
 * The one bottom-sheet shell every modal in the app uses.
 *
 * It exists because dismissal is not a per-screen detail — it is where a real
 * bug lived. Each sheet used to close on `mousedown`, which fires *before*
 * `blur`, so the focused input was unmounted while it was still the first
 * responder and the keyboard was still up. Combined with the native keyboard
 * resize (see `dismissKeyboard`) that could strand the WKWebView in a state
 * where nothing was typeable until the app was relaunched.
 *
 * So this component owns three things no caller should have to remember:
 *   1. dismiss on `click`, and only when the backdrop itself was hit, so blur
 *      has already run by the time anything unmounts;
 *   2. release the keyboard before handing control back to the caller;
 *   3. release it again on unmount, covering closes the caller drives itself
 *      (a successful save) rather than routing through the backdrop.
 *
 * Callers keep rendering their own sheet contents; they no longer write
 * backdrops, `stopPropagation`, or focus handling.
 */
export function ModalSheet({
  onClose,
  children,
  backdropClassName = 'modal-backdrop',
  sheetClassName = 'sheet',
  showHandle = true,
  labelledBy,
}: {
  onClose: () => void
  children: ReactNode
  /** Full class string for the backdrop; defaults to the standard `modal-backdrop`. */
  backdropClassName?: string
  /** Full class string for the sheet; defaults to the standard `sheet`. */
  sheetClassName?: string
  showHandle?: boolean
  labelledBy?: string
}) {
  // Read through a ref so the unmount cleanup never captures a stale closure
  // and never re-runs just because the caller passed a new function identity.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const requestClose = useCallback(() => {
    void dismissKeyboard().finally(() => onCloseRef.current())
  }, [])

  // The native bar draws above the web view, so while a sheet is up it sits on
  // top of the sheet and buries whatever is at the bottom of it — the Save
  // button, in the case of the event editor. Apple's own sheets cover the tab
  // bar; this makes ours do the same, for every modal at once.
  useEffect(() => {
    if (modalDepth.open()) void setNativeTabBarVisible(false)
    return () => {
      if (modalDepth.close()) void setNativeTabBarVisible(true)
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      // Backstop for closes that bypass requestClose entirely.
      void dismissKeyboard()
    }
  }, [requestClose])

  return (
    <div
      className={backdropClassName}
      // Only a tap that lands on the backdrop itself dismisses. Checking the
      // target beats stopPropagation on the sheet: a drag that starts inside
      // the sheet and ends outside it no longer closes the modal by accident.
      onClick={(event) => { if (event.target === event.currentTarget) requestClose() }}
    >
      <section className={sheetClassName} role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        {showHandle ? <div className="sheet-handle" /> : null}
        {children}
      </section>
    </div>
  )
}
