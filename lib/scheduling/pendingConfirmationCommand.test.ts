import { describe, expect, it, vi } from 'vitest'
import { pendingConfirmationCommandId } from './pendingConfirmationCommand'

describe('pending confirmation command identity', () => {
  it('reuses the proposal command after a lost response', () => {
    const generate = vi.fn(() => 'new-command')
    expect(pendingConfirmationCommandId('proposal-command', generate)).toBe('proposal-command')
    expect(generate).not.toHaveBeenCalled()
  })

  it('creates one command for a legacy proposal that has none', () => {
    const generate = vi.fn(() => 'new-command')
    expect(pendingConfirmationCommandId(undefined, generate)).toBe('new-command')
    expect(generate).toHaveBeenCalledOnce()
  })
})
