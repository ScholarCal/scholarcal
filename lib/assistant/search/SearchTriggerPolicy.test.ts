import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SearchTriggerPolicy } from './SearchTriggerPolicy'

const policy = new SearchTriggerPolicy()

describe('search stays out of the ordinary scheduling path', () => {
  it('TC-STP-01: a self-contained scheduling request permits no lookup', () => {
    // The headline requirement: adding search must not make every ordinary
    // request pay for a search call.
    expect(policy.permitsLookup('schedule lunch tomorrow at noon')).toBe(false)
    expect(policy.permitsLookup('add hanging out with lici and daniel 8pm today')).toBe(false)
    expect(policy.permitsLookup('move my 3pm to 4pm')).toBe(false)
    expect(policy.permitsLookup('cancel dentist on friday')).toBe(false)
  })

  it('TC-STP-02: those turns cannot end in a bare answer either', () => {
    expect(policy.permitsAnswer('schedule lunch tomorrow at noon')).toBe(false)
  })

  it('TC-STP-03: an empty message permits nothing', () => {
    expect(policy.permitsLookup('   ')).toBe(false)
    expect(policy.permitsAnswer('')).toBe(false)
  })
})

describe('direct questions are permitted, scheduling or not', () => {
  it('TC-STP-04: a one-off question permits both a lookup and an answer', () => {
    expect(policy.permitsLookup('when is avengers doomsday out?')).toBe(true)
    expect(policy.permitsAnswer('when is avengers doomsday out?')).toBe(true)
  })

  it('TC-STP-05: an interrogative opener counts without a question mark', () => {
    expect(policy.isQuestion('when does the next heat home game start')).toBe(true)
    expect(policy.permitsAnswer('what time do the libraries close')).toBe(true)
  })

  it('TC-STP-06: an explicit search verb permits a lookup', () => {
    expect(policy.permitsLookup('look up upcoming miami heat home games')).toBe(true)
    expect(policy.permitsLookup('search for flight ba209 status')).toBe(true)
  })

  it('TC-STP-07: a pasted link permits a lookup', () => {
    expect(policy.permitsLookup('https://www.marvel.com/movies/avengers-doomsday')).toBe(true)
  })
})

describe('a fact that would set a date or place is permitted even inside an instruction', () => {
  it('requires a lookup before scheduling a named movie or game without a date', () => {
    expect(policy.requiresLookupForScheduling('Schedule Avengers: Doomsday on my calendar')).toBe(true)
    expect(policy.permitsLookup('Schedule Avengers: Doomsday on my calendar')).toBe(true)
    expect(policy.requiresLookupForScheduling('Add the next Heat game')).toBe(true)
    expect(policy.requiresLookupForScheduling('Schedule lunch tomorrow at noon')).toBe(false)
    expect(policy.requiresLookupForScheduling('Schedule movie night')).toBe(false)
    expect(policy.requiresLookupForScheduling('Schedule Avengers: Doomsday on October 7')).toBe(false)
  })
  it('TC-STP-08: scheduling around an external fact still permits a lookup', () => {
    // Vetoing here would be the damaging mistake: the model would schedule off
    // stale training data instead of searching.
    expect(policy.permitsLookup('schedule a watch party for when avengers doomsday comes out')).toBe(true)
    expect(policy.permitsLookup('add the next heat home game to my calendar')).toBe(true)
    expect(policy.permitsLookup('book time around my flight on the 12th')).toBe(true)
  })

  it('TC-STP-09: but the answer must not replace the write the user asked for', () => {
    expect(policy.permitsAnswer('add the next heat home game to my calendar')).toBe(false)
    expect(policy.permitsAnswer('when does it come out? add it to my calendar')).toBe(false)
  })
})

describe('a follow-up question about an established timetable forces a lookup', () => {
  it('TC-STP-12: a bare "earlier/later" follow-up forces a lookup when the topic is in recent context', () => {
    // ACC-SRCH-005: the model previously answered this kind of turn with a
    // guess ("it typically runs every two hours") instead of searching.
    expect(policy.requiresLookupForFactQuestion(
      'is there an earlier brightline on Friday or a later brightline on Sunday?',
      'Brightline to Orlando (tentative) — Friday, October 16, 9:38 PM–12:19 AM',
    )).toBe(true)
  })

  it('TC-STP-13: the cue can live in the current message alone', () => {
    expect(policy.requiresLookupForFactQuestion('what time is the next train?')).toBe(true)
  })

  it('TC-STP-14: a non-question is left to requiresLookupForScheduling instead', () => {
    expect(policy.requiresLookupForFactQuestion('book the earlier train on Friday')).toBe(false)
  })

  it('TC-STP-15: a question with no external-fact cue anywhere is not forced', () => {
    expect(policy.requiresLookupForFactQuestion('are you sure that works for me?', 'lunch tomorrow at noon')).toBe(false)
  })

  it('TC-STP-17: a comparative about your own plans is not a timetable, even after a clock time', () => {
    expect(policy.requiresLookupForFactQuestion('can we meet earlier?', 'Lunch with Sam tomorrow at 1 PM')).toBe(false)
    expect(policy.requiresLookupForFactQuestion('is there a later time that works?', 'Lunch with Sam tomorrow at 1 PM')).toBe(false)
    expect(policy.requiresLookupForFactQuestion('is there an earlier one?', 'Brightline to Orlando, Friday 9:38 PM')).toBe(true)
  })

  it('TC-STP-19: "another one" needs no article and still forces a lookup; "another time" does not', () => {
    expect(policy.requiresLookupForFactQuestion('Is there another one?', 'Brightline to Orlando, Friday 9:38 PM')).toBe(true)
    expect(policy.requiresLookupForFactQuestion('Is there another time?', 'Lunch with Sam tomorrow at 1 PM')).toBe(false)
  })

  it('TC-STP-18: the forced query carries the topic from recent turns', () => {
    const query = policy.buildFactLookupQuery('is there an earlier one?', 'Brightline to Orlando — Friday, October 16, 9:38 PM')
    expect(query).toContain('is there an earlier one?')
    expect(query).toContain('Brightline to Orlando')
    expect(policy.buildFactLookupQuery('x', 'y'.repeat(1000)).length).toBeLessThan(520)
  })

  it('TC-STP-20: the model\'s own web_lookup query for a follow-up still gets the recent turns attached', () => {
    const context = 'Brightline to Orlando — Friday, October 16, 9:38 PM'
    const query = policy.factLookupQueryFor('is there an earlier one?', context, 'earlier departure times')
    expect(query).toContain('earlier departure times')
    expect(query).toContain('Brightline to Orlando')
    expect(policy.factLookupQueryFor('is there an earlier one?', context, null)).toContain('is there an earlier one?')
    expect(policy.factLookupQueryFor('can we meet earlier?', 'Lunch with Sam tomorrow at 1 PM', 'x')).toBeNull()
    const route = readFileSync(join(process.cwd(), 'app/api/assistant/schedule/route.ts'), 'utf8')
    expect(route).toContain('searchTriggerPolicy.factLookupQueryFor(')
    expect(route).toContain('modelLookup.success ? modelLookup.data.query : null')
  })

  it('TC-STP-16: "earlier"/"later" alone, with no prior clock time in context, is not forced', () => {
    // Guards against misfiring on an ordinary scheduling negotiation like
    // "can we meet earlier?" that never named a specific time.
    expect(policy.requiresLookupForFactQuestion('can we meet earlier?', 'lunch with Sam tomorrow')).toBe(false)
  })
})

describe('word matching does not misfire', () => {
  it('TC-STP-10: a scheduling verb inside a longer word is not a scheduling verb', () => {
    // "address" contains "add"; without word boundaries this turn would be
    // wrongly classed as a calendar instruction.
    expect(policy.permitsLookup('what is the address of the kaseya center')).toBe(true)
  })

  it('TC-STP-11: a non-question, non-scheduling remark is left to the model', () => {
    // Neither clearly a question nor an instruction: permitted, because the
    // policy only vetoes turns it is confident about.
    expect(policy.permitsLookup('miami heat tickets')).toBe(true)
    // Permitting a lookup is not the same as permitting an answer to stand in
    // for a write.
    expect(policy.permitsAnswer('miami heat tickets')).toBe(false)
  })
})

describe('explicit web requests (SRCH-013)', () => {
  it('TC-STP-21: asking for the web forces a lookup and allows an answer', () => {
    for (const message of [
      'search the web for the CS 61B final exam date',
      'browse the internet for cheap flights to Austin',
      'google the Warriors next game',
      'Google how to connect Canvas to my calendar',
      'Please google Gemini meeting recap features',
      'please google calendar sync limits',
      'google Gemini meeting recap features',
      'Google meeting recap: best AI tools for Zoom',
      'Google home insurance quotes',
      'Google voice recorder reviews and summarize the results',
      'look up the Apple WWDC dates online',
      'can you find the syllabus on the web?',
      'open https://example.edu/schedule and summarize it',
      'look up when the library closes',
    ]) {
      expect(policy.requestsWebLookup(message), message).toBe(true)
      expect(policy.permitsLookup(message), message).toBe(true)
      expect(policy.explicitWebLookupQuery(message)).toBe(message)
    }
    expect(policy.permitsAnswer('browse the web for the CS 61B final date')).toBe(true)
    // Still a write when the owner also asked to schedule it.
    expect(policy.permitsAnswer('search the web for the 61B final and add it to my calendar')).toBe(false)
  })

  it('TC-STP-22: searching your own data or scheduling an online meeting is not a web request', () => {
    for (const message of [
      'search my notes for photosynthesis',
      'look up my 3pm meeting',
      "Look up why my Canvas assignments aren't showing",
      'Google Meet: what did we decide in my last meeting?',
      'Google Voice: what did we discuss in my last call?',
      'Google Maps: where did I save my parking spot?',
      'Google Pixel Buds: did I mention them in my last meeting?',
      "Google Calendar isn't showing my Canvas assignments",
      'google docs link from my last lecture',
      'schedule an online meeting with Sam tomorrow at 2pm',
      'find a time for an online study group',
      'add lunch tomorrow at noon',
    ]) {
      expect(policy.requestsWebLookup(message), message).toBe(false)
      expect(policy.explicitWebLookupQuery(message)).toBeNull()
    }
    expect(policy.permitsLookup('schedule an online meeting with Sam tomorrow at 2pm')).toBe(false)
  })
})
