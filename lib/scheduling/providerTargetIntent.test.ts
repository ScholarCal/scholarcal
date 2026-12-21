import { describe, expect, it } from 'vitest'
import {
  applyExplicitProviderTargetOverride,
  explicitlyAuthorizesImmediateProviderUpdate,
  explicitProviderTargetOverride,
} from './providerTargetIntent'

describe('explicit calendar provider targeting', () => {
  it.each([
    ['Add SC day to Google Calendar', ['google']],
    ['Schedule this on my Outlook calendar', ['microsoft']],
    ['Put it on Microsoft 365 Calendar', ['microsoft']],
    ['Create it on Google Calendar and Outlook', ['google', 'microsoft']],
    ['Add it to both Google and Outlook calendars', ['google', 'microsoft']],
  ])('maps an explicit provider phrase: %s', (message, expected) => {
    expect(explicitProviderTargetOverride(message)).toEqual(expected)
  })

  it('distinguishes an omitted destination from an explicit ScholarCal-only request', () => {
    expect(explicitProviderTargetOverride('Schedule Study Time tomorrow at 9')).toBeNull()
    expect(explicitProviderTargetOverride('Save this in ScholarCal only')).toEqual([])
    expect(explicitProviderTargetOverride('Save this only in ScholarCal')).toEqual([])
  })

  it('honors provider negation instead of treating the mention as a destination', () => {
    expect(explicitProviderTargetOverride('Use Outlook, not Google Calendar')).toEqual(['microsoft'])
    expect(explicitProviderTargetOverride("Don't add this to Google Calendar")).toEqual([])
  })

  it('does not mistake product names or event titles for destination instructions', () => {
    expect(explicitProviderTargetOverride('Create an event titled Google Calendar migration tomorrow')).toBeNull()
    expect(explicitProviderTargetOverride('Remind me to review an email from Outlook')).toBeNull()
    expect(explicitProviderTargetOverride('Add a Google Meet link')).toBeNull()
  })

  it('overrides an omitted or broadened model target with the raw user instruction', () => {
    const intent = {
      action: 'create',
      event: {
        title: 'SC day',
        target_providers: ['google', 'microsoft'],
      },
    }

    expect(applyExplicitProviderTargetOverride(intent, 'Add SC day to Google Calendar')).toMatchObject({
      event: { target_providers: ['google'] },
    })
  })

  it('does not alter unrelated intents', () => {
    const intent = { action: 'greet' }
    expect(applyExplicitProviderTargetOverride(intent, 'Hello Google Calendar')).toBe(intent)
  })

  it('does not let calendar sync wording hallucinate Google Meet conferencing', () => {
    const result = applyExplicitProviderTargetOverride({
      action: 'create',
      addMeet: true,
      event: { title: 'SC day', meeting_link: 'google_meet' },
    }, 'Sync SC day to Google Calendar') as any

    expect(result).toMatchObject({
      addMeet: false,
      event: { target_providers: ['google'] },
    })
    expect(result.event).not.toHaveProperty('meeting_link')
  })

  it('preserves conferencing when the user explicitly requests it', () => {
    expect(applyExplicitProviderTargetOverride({
      action: 'create',
      addMeet: true,
      event: { title: 'SC day', meeting_link: 'google_meet' },
    }, 'Add a Google Meet link and save it to Google Calendar')).toMatchObject({
      addMeet: true,
      event: { meeting_link: 'google_meet', target_providers: ['google'] },
    })
  })
})

describe('explicit provider update authorization', () => {
  it('treats the exact report enrichment imperative as authorization', () => {
    expect(explicitlyAuthorizesImmediateProviderUpdate({
      action: 'update',
      event: {
        id: '22222222-2222-4222-8222-222222222222',
        color: '#eab308',
        target_providers: ['google'],
      },
    }, "Make the colour gold, also add it to my Google calendar if you haven't already"))
      .toBe(true)
  })

  it.each([
    ['Add it to Google Calendar', ['google']],
    ["Push it to Outlook Calendar if it isn't there already", ['microsoft']],
  ])('preserves a provider-only immediate update: %s', (message, targetProviders) => {
    expect(explicitlyAuthorizesImmediateProviderUpdate({
      action: 'update',
      event: {
        id: '22222222-2222-4222-8222-222222222222',
        target_providers: targetProviders,
      },
    }, message)).toBe(true)
  })

  it('does not infer authorization from a provider mention without a write imperative', () => {
    expect(explicitlyAuthorizesImmediateProviderUpdate({
      action: 'update',
      event: { id: '22222222-2222-4222-8222-222222222222', color: '#eab308' },
    }, 'Is this event on Google Calendar?')).toBe(false)
  })

  it.each([
    ['participant change', { participants: ['friend@example.com'] }],
    ['time change', { start_time: '15:00' }],
    ['recurrence change', { recurrence_rule: 'FREQ=WEEKLY;COUNT=4' }],
  ])('keeps a %s behind confirmation', (_label, riskyFields) => {
    expect(explicitlyAuthorizesImmediateProviderUpdate({
      action: 'update',
      event: {
        id: '22222222-2222-4222-8222-222222222222',
        target_providers: ['google'],
        ...riskyFields,
      },
    }, 'Add it to Google Calendar')).toBe(false)
  })

  it.each([
    ['time move', 'Move it to 3 PM and add it to Google Calendar'],
    ['24-hour time move', 'Set it to 15:00 and add it to Google Calendar'],
    ['calendar-date move', 'Change it to August 22 and add it to Google Calendar'],
    ['participant invite', 'Invite friend@example.com and add it to Google Calendar'],
    ['recurrence mutation', 'Make it repeat every Monday and add it to Google Calendar'],
    ['conferencing mutation', 'Add a Teams meeting and put it on Outlook Calendar'],
    ['cancellation', 'Cancel the event and add it to Google Calendar'],
    ['reminder mutation', 'Set a reminder for 10 minutes before and add it to Google Calendar'],
  ])('uses the raw prompt to keep an omitted %s behind confirmation', (_label, message) => {
    expect(explicitlyAuthorizesImmediateProviderUpdate({
      action: 'update',
      event: {
        id: '22222222-2222-4222-8222-222222222222',
        target_providers: message.includes('Outlook') ? ['microsoft'] : ['google'],
      },
    }, message)).toBe(false)
  })

  it.each([
    ['reminder schedule', { reminder_minutes: [10] }],
    ['local-time reminder', { reminder_local_times: ['09:00'] }],
    ['standalone meeting link', { meeting_link: 'google_meet' }],
    ['cancellation status', { status: 'cancelled' }],
  ])('keeps an extracted %s behind confirmation', (_label, riskyFields) => {
    expect(explicitlyAuthorizesImmediateProviderUpdate({
      action: 'update',
      event: {
        id: '22222222-2222-4222-8222-222222222222',
        target_providers: ['google'],
        ...riskyFields,
      },
    }, 'Add it to Google Calendar')).toBe(false)
  })
})
