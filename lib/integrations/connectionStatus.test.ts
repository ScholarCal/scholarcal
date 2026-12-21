import { describe, expect, it } from 'vitest'
import { integrationConnectionActionLabel } from './connectionStatus'

describe('integrationConnectionActionLabel', () => {
  it('prompts an expired Calendly connection to reconnect', () => {
    expect(integrationConnectionActionLabel('expired')).toBe('Reconnect')
  })

  it('uses the normal connect action when there is no prior connection', () => {
    expect(integrationConnectionActionLabel(undefined)).toBe('Connect')
  })
})
