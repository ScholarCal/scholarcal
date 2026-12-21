import type { CreateScheduleIntent } from '@/lib/scheduling/schema'

type Turn = { role: 'user' | 'assistant'; content: string }
type EventDraft = Partial<CreateScheduleIntent['event']> & { title?: string; date?: string }

/**
 * Resolves casual event language at the boundary between model extraction and
 * command validation. The model extracts fields; this policy owns defaults.
 * Explicit user instructions always outrank inferred values.
 */
export class AssistantEventCreationPolicy {
  constructor(
    private readonly now: Date,
    private readonly timezone: string,
    private readonly defaultDurationMinutes = 60,
  ) {}

  get localNow(): string {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: this.timezone,
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short',
    }).format(this.now)
  }

  /** A partial clarification can be completed when the missing fields have defaults. */
  complete(candidate: unknown, message: string, history: readonly Turn[] = []): unknown {
    if (!candidate || typeof candidate !== 'object') return candidate
    const value = candidate as { action?: string; event?: EventDraft; partial_event?: EventDraft }
    if (value.action !== 'create' && value.action !== 'ask_clarification') return candidate
    const request = this.requestText(message, history)
    const source = { ...this.draftFromRequest(request), ...(value.event ?? value.partial_event ?? {}) }
    if (!source || !source.title || !source.date) return candidate
    const startsNow = /\bright now\b|\bstarting now\b/i.test(request)
      && !/\b(?:at\s+)?\d{1,2}:\d{2}\b|\b\d{1,2}\s*(?:am|pm)\b/i.test(request)
    if (startsNow) source.date = this.roundedNow.toLocaleDateString('en-CA', { timeZone: this.timezone })

    const start = this.startClock(source, request)
    if (start === null) return {
      action: 'ask_clarification', missing_fields: ['start_time'], partial_event: source,
    }
    if (!source.all_day && !start) return candidate

    const explicitDuration = this.explicitDuration(request)
    const duration = explicitDuration ?? this.defaultDurationMinutes
    const end = source.all_day ? undefined : explicitDuration !== null
      ? this.addMinutes(start!, duration)
      : source.end_time ?? this.addMinutes(start!, duration)
    const reminder = this.reminderChoice(request)
    // A request to set a reminder for an all-day event needs a clock time.
    // Preserve the model's explicit local-time choice when the user did not
    // supply one; timed events instead inherit the account reminder setting.
    if (source.all_day && reminder.mode === 'default' && /\bremind(?:er)?\b/i.test(request)
      && Array.isArray(source.reminder_local_times) && source.reminder_local_times.length > 0) {
      reminder.mode = 'custom'
      reminder.localTimes = source.reminder_local_times
    }

    return {
      ...value,
      action: 'create',
      event: {
        ...source,
        ...(start ? { start_time: start } : {}),
        ...(end ? { end_time: end } : {}),
        reminder_minutes: reminder.minutes,
        reminder_local_times: reminder.localTimes,
        reminder_mode: reminder.mode,
      },
    }
  }

  private requestText(message: string, history: readonly Turn[]): string {
    if (/\b(?:schedule|create|add|book|plan|set up)\b/i.test(message)) return message
    const lastRequestIndex = history.findLastIndex((turn) => turn.role === 'user' && /\b(?:schedule|create|add|book|plan|set up)\b/i.test(turn.content))
    return lastRequestIndex < 0 ? message : [
      ...history.slice(lastRequestIndex).filter((turn) => turn.role === 'user').map((turn) => turn.content),
      message,
    ].join(' ')
  }

  private draftFromRequest(request: string): EventDraft {
    const title = request.match(/\b(?:called|titled|named)\s+["“]?([^"”]+?)(?=\s+(?:on|to|at|for|today|tomorrow)\b|["”.,]|$)/i)?.[1]?.trim()
      ?? request.match(/\b(?:schedule|add|create)\s+(?:an?\s+)?(?:event\s+)?["“]?([^"”]+?)(?=\s+(?:on|to|at|for|today|tomorrow)\b|["”.,]|$)/i)?.[1]?.trim()
    const today = this.now.toLocaleDateString('en-CA', { timeZone: this.timezone })
    if (!title) return {}
    if (/\btomorrow\b/i.test(request)) {
      const next = new Date(`${today}T12:00:00Z`)
      next.setUTCDate(next.getUTCDate() + 1)
      return { title, date: next.toISOString().slice(0, 10) }
    }
    return /\btoday\b|\bright now\b/i.test(request) ? { title, date: today } : {}
  }

  private startClock(event: EventDraft, request: string): string | null | undefined {
    const specifiesClock = /\b(?:at\s+)?\d{1,2}:\d{2}\b|\b\d{1,2}\s*(?:am|pm)\b/i.test(request)
    if (/\bright now\b|\bstarting now\b/i.test(request) && !specifiesClock) {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: this.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).formatToParts(this.roundedNow)
      const hours = Number(parts.find((part) => part.type === 'hour')?.value ?? 0)
      const minutes = Number(parts.find((part) => part.type === 'minute')?.value ?? 0)
      return this.formatMinutes(hours * 60 + minutes)
    }
    // For an unqualified clock time, prefer the next plausible time today.
    // Explicit AM/PM and time-of-day words are never rewritten.
    const clockMentions = [...request.matchAll(/\b(?:at\s+)?(1[0-2]|[1-9]):([0-5]\d)\b/g)]
    if (clockMentions.length > 1) return event.start_time
    const bare = clockMentions[0]
    if (!bare) return event.start_time
    const am = Number(bare[1]) % 12 * 60 + Number(bare[2])
    const pm = am + 12 * 60
    if (/\b(?:pm|p\.m\.|afternoon|evening|tonight)\b/i.test(request)) return this.formatMinutes(pm)
    if (/\b(?:am|a\.m\.|morning)\b/i.test(request)) return this.formatMinutes(am)
    const localDate = this.now.toLocaleDateString('en-CA', { timeZone: this.timezone })
    if (event.date !== localDate) return this.formatMinutes(pm)
    const localMinutes = this.localMinutes()
    const selected = [am, pm].filter((candidate) => candidate >= localMinutes)
    if (selected.length === 1) return this.formatMinutes(selected[0])
    if (selected.length === 2) return this.formatMinutes(pm)
    return null
  }

  private get roundedNow(): Date {
    return new Date(Math.ceil(this.now.getTime() / 60_000) * 60_000)
  }

  private localMinutes(): number {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: this.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(this.now)
    return Number(parts.find((part) => part.type === 'hour')?.value ?? 0) * 60
      + Number(parts.find((part) => part.type === 'minute')?.value ?? 0)
      + Number(this.now.getSeconds() > 0)
  }

  private explicitDuration(request: string): number | null {
    const match = request.match(/\b(\d{1,3})\s*(minutes?|mins?|hours?|hrs?)\b(?!\s*before)/i)
    if (!match) return null
    const count = Number(match[1])
    return /^(hours?|hrs?)$/i.test(match[2]) ? count * 60 : count
  }

  private reminderChoice(request: string): {
    mode: 'default' | 'none' | 'custom'; minutes: number[]; localTimes: string[]
  } {
    if (/\b(?:no reminders?|without (?:a )?reminders?|do not remind|don't remind)\b/i.test(request)) {
      return { mode: 'none', minutes: [], localTimes: [] }
    }
    if (/\b(?:when it starts|at (?:the )?start|when (?:the )?event starts|at start time)\b/i.test(request)) {
      return { mode: 'custom', minutes: [0], localTimes: [] }
    }
    const explicit = request.match(/\b(?:remind(?:er)?(?: me)?\s*)?(\d{1,3})\s*(minutes?|mins?|hours?|hrs?)\s*before\b/i)
    if (explicit) {
      const offset = Number(explicit[1]) * (/^(hours?|hrs?)$/i.test(explicit[2]) ? 60 : 1)
      return { mode: 'custom', minutes: [offset], localTimes: [] }
    }
    const wallTime = request.match(/\bremind(?: me)?\s+at\s+(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\b/i)
    if (wallTime) {
      const hour = Number(wallTime[1]) % 12 + (wallTime[3].toLowerCase() === 'pm' ? 12 : 0)
      return { mode: 'custom', minutes: [], localTimes: [
        `${String(hour).padStart(2, '0')}:${wallTime[2] ?? '00'}`,
      ] }
    }
    return { mode: 'default', minutes: [], localTimes: [] }
  }

  private addMinutes(start: string, amount: number): string {
    const [hours, minutes] = start.split(':').map(Number)
    return this.formatMinutes(hours * 60 + minutes + amount)
  }

  private formatMinutes(value: number): string {
    const normalized = ((value % 1_440) + 1_440) % 1_440
    return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`
  }
}
