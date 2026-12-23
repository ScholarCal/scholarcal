import {
  AI_CONSENT_VERSION,
  AI_PERMISSION_REQUIRED_CODE,
  AI_PERMISSION_REQUIRED_MESSAGE,
  type AiDataConsent,
} from '../../../lib/privacy/aiDisclosure'

/**
 * IOS-028: nothing goes to an AI company from this phone until its owner said
 * yes. The server enforces a "no" for the whole account (SEC-018); this keeps
 * "not asked yet" from counting as a yes here.
 */

export type AiConsentSettings = {
  ai_data_consent?: string | null
  ai_data_consent_version?: number | null
}

export function readAiConsent(settings: AiConsentSettings | null | undefined): AiDataConsent | null {
  const value = settings?.ai_data_consent
  if (value !== 'granted' && value !== 'declined') return null
  // A no stands whatever it was asked about; a yes covers only what it was shown.
  if (value === 'granted' && (settings?.ai_data_consent_version ?? 0) < AI_CONSENT_VERSION) return null
  return value
}

/** Null settings are still loading; asking on that would flash the question at people who answered. */
export function needsAiPermission(settings: AiConsentSettings | null | undefined): boolean {
  return Boolean(settings) && readAiConsent(settings) === null
}

const AI_REQUESTS: ReadonlyArray<{ method: string; path: RegExp }> = [
  { method: 'POST', path: /^\/api\/assistant\/(schedule|attachments)$/ },
  { method: 'POST', path: /^\/api\/voice\/(transcribe|speak)$/ },
  { method: 'POST', path: /^\/api\/meetings\/(start|transcribe-token)$/ },
  { method: 'POST', path: /^\/api\/meetings\/[^/]+\/(ask|insights|process)$/ },
  { method: 'POST', path: /^\/api\/meetings\/youtube\/(playlist\/)?summary$/ },
  { method: 'POST', path: /^\/api\/schedules\/upload$/ },
  { method: 'POST', path: /^\/api\/companion\/ask$/ },
  { method: 'GET', path: /^\/api\/companion\/prep$/ },
]

export function isAiRequest(path: string, method = 'GET'): boolean {
  const bare = path.split('?')[0]
  return AI_REQUESTS.some((rule) => rule.method === method.toUpperCase() && rule.path.test(bare))
}

let current: AiDataConsent | null = null

const storageKey = (userId: string) => `scholarcal.ai-permission.${userId}`

/** Records the owner's answer for this run and for launches that cannot reach the server. */
export function setAiConsent(userId: string, consent: AiDataConsent | null): void {
  current = consent
  try {
    if (consent) localStorage.setItem(storageKey(userId), `${consent}:${AI_CONSENT_VERSION}`)
    else localStorage.removeItem(storageKey(userId))
  } catch { /* storage unavailable: the server copy still counts */ }
}

/** The answer this phone last knew, for a launch where settings could not be read. */
export function restoreAiConsent(userId: string): void {
  current = null
  try {
    const [value, version] = (localStorage.getItem(storageKey(userId)) ?? '').split(':')
    current = readAiConsent({ ai_data_consent: value, ai_data_consent_version: Number(version) })
  } catch { /* unknown stays unknown, which sends nothing */ }
}

/** Signing out: the next person on this phone answers for themselves. */
export function forgetAiConsent(): void {
  current = null
}

/** Why this request must not leave the phone, or null when it may. */
export function aiRequestRefusal(path: string, method?: string): { message: string; code: string } | null {
  if (current === 'granted' || !isAiRequest(path, method)) return null
  return {
    message: current === 'declined'
      ? AI_PERMISSION_REQUIRED_MESSAGE
      : 'Choose whether to allow AI features in Settings first. Nothing was sent.',
    code: AI_PERMISSION_REQUIRED_CODE,
  }
}
