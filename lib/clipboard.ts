/**
 * Copy text to the clipboard, falling back to a hidden textarea +
 * execCommand('copy') when the async Clipboard API is missing or rejects.
 *
 * navigator.clipboard.writeText rejects when the document is not focused
 * (e.g. right after a dialog/toast steals focus), in non-secure contexts, in
 * some embedded webviews (Electron/Capacitor) and on Safari when the user
 * activation has been consumed. The legacy path still works in those cases.
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // fall through to the legacy path
    }
  }
  return legacyCopy(text)
}

function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined') return false
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '0'
  textarea.style.left = '0'
  textarea.style.opacity = '0'
  textarea.style.pointerEvents = 'none'
  document.body.appendChild(textarea)
  const previousFocus = document.activeElement as HTMLElement | null
  try {
    textarea.focus()
    textarea.select()
    textarea.setSelectionRange(0, text.length)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    document.body.removeChild(textarea)
    previousFocus?.focus?.()
  }
}
