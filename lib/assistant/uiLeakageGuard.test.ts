import { describe, expect, it } from 'vitest'
import { DEFAULT_UI_LEAKAGE_FALLBACK, stripUiMechanicLeakage } from './uiLeakageGuard'

describe('stripUiMechanicLeakage', () => {
  it('replaces a message that narrates the workflow card', () => {
    const leaked = 'I have not created any events from this request yet; 2 later events remain queued behind this decision. The nearest open alternative is 7:00 PM–9:41 PM. Use the workflow card to choose the alternative, schedule anyway, skip this item, or cancel the workflow.'
    expect(stripUiMechanicLeakage(leaked)).toBe(DEFAULT_UI_LEAKAGE_FALLBACK)
  })

  it('replaces a message that tells the user to click a button', () => {
    expect(stripUiMechanicLeakage('Click the button to confirm.')).toBe(DEFAULT_UI_LEAKAGE_FALLBACK)
  })

  it('leaves an ordinary conflict question untouched', () => {
    // "schedule anyway" alone, asked as a genuine question, is normal
    // conversational English and must not be treated as a leak.
    const clean = 'That conflicts with "Exam 2" (6:00 PM–7:00 PM). Would you like to schedule at 7:00 PM–9:41 PM instead, or schedule anyway?'
    expect(stripUiMechanicLeakage(clean)).toBe(clean)
  })

  it('leaves a plain one-sentence message untouched', () => {
    expect(stripUiMechanicLeakage('Got it, lunch tomorrow from noon to 1pm.')).toBe('Got it, lunch tomorrow from noon to 1pm.')
  })

  it('accepts a custom fallback', () => {
    expect(stripUiMechanicLeakage('Use the workflow card to proceed.', 'custom fallback')).toBe('custom fallback')
  })
})
