export class MeetingError extends Error {
  code: string
  details?: Record<string, unknown>

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message)
    this.code = code
    this.details = details
  }
}

export function toMeetingError(err: unknown, fallbackCode = 'MEETING_AUDIO_INTERNAL_ERROR'): MeetingError {
  if (err instanceof MeetingError) return err
  if (err instanceof Error) return new MeetingError(fallbackCode, err.message)
  return new MeetingError(fallbackCode, 'Unknown error')
}
