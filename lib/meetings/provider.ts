// PROTECTED SURFACE — do not change this without doing X.
// Invariant: a bot joins a meeting only under an explicit authorization mode
// (Zoom OBF just-in-time token or account-level RTMS); an unknown mode must
// fail closed at session start, never join silently.
// Governing requirement(s): BOT-001, BOT-002, BOT-005 (docs/spec/meeting-capture-bots.md)
// Regression tests: lib/meetings/provider.test.ts
// If behavior must change: follow docs/spec/MASTER_SPEC.md section 11.

import type { StartMeetingInput, StopMeetingInput } from './schema'

export type StartMeetingResult = {
  external_session_id: string
  started_at: string
}

export type StopMeetingResult = {
  stopped_at: string
  status: 'processing' | 'completed'
}

export interface MeetingsProvider {
  start(input: StartMeetingInput, authorization?: MeetingJoinAuthorization): Promise<StartMeetingResult>
  stop(externalSessionId: string, input: StopMeetingInput): Promise<StopMeetingResult>
}

export type MeetingJoinAuthorization =
  | { provider: 'zoom'; mode: 'obf'; obf_token: string }
  | { provider: 'zoom'; mode: 'rtms' }

class NoopMeetingsProvider implements MeetingsProvider {
  async start(): Promise<StartMeetingResult> {
    return {
      external_session_id: `local-${crypto.randomUUID()}`,
      started_at: new Date().toISOString(),
    }
  }

  async stop(): Promise<StopMeetingResult> {
    return {
      stopped_at: new Date().toISOString(),
      status: 'processing',
    }
  }
}

class MeetilyHttpProvider implements MeetingsProvider {
  constructor(private readonly baseUrl: string, private readonly apiKey?: string) {}

  private async call(path: string, body: unknown) {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify(body),
    })

    if (!res.ok) {
      const payload = await res.json().catch(() => ({})) as { error?: string; message?: string }
      throw new Error(payload.error ?? payload.message ?? `Meetily request failed: ${res.status}`)
    }

    return res.json().catch(() => ({})) as Promise<Record<string, unknown>>
  }

  async start(input: StartMeetingInput, authorization?: MeetingJoinAuthorization): Promise<StartMeetingResult> {
    const payload = await this.call('/api/recording/start', {
      ...input,
      ...(authorization ? { join_authorization: authorization } : {}),
    })
    return {
      external_session_id: String(payload.session_id ?? payload.id ?? crypto.randomUUID()),
      started_at: String(payload.started_at ?? new Date().toISOString()),
    }
  }

  async stop(externalSessionId: string, input: StopMeetingInput): Promise<StopMeetingResult> {
    const payload = await this.call('/api/recording/stop', { session_id: externalSessionId, ...input })
    return {
      stopped_at: String(payload.stopped_at ?? new Date().toISOString()),
      status: 'processing',
    }
  }
}

export function getMeetingsProvider(): MeetingsProvider {
  const baseUrl = process.env.MEETILY_BASE_URL
  if (!baseUrl) return new NoopMeetingsProvider()
  return new MeetilyHttpProvider(baseUrl.replace(/\/$/, ''), process.env.MEETILY_API_KEY)
}
