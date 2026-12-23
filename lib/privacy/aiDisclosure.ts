/**
 * Who receives personal data for AI features, and what (IOS-028, SEC-018).
 *
 * One list, shown word for word on the iPhone permission screen, in the phone's
 * Settings and in web Settings, so the disclosure cannot drift between them.
 * Imported by the mobile bundle: no `@/` alias and no server-only imports here.
 *
 * Raise AI_CONSENT_VERSION when a company is added or receives something new;
 * the phone then asks everyone again.
 */
export const AI_CONSENT_VERSION = 2

export type AiDataConsent = 'granted' | 'declined'

export type AiDataRecipient = { name: string; receives: string }

export const AI_DATA_RECIPIENTS: readonly AiDataRecipient[] = [
  {
    name: 'OpenAI',
    receives: 'What you type or say to ScholarCal, support messages you send us, files and photos you attach, meeting audio and transcripts, and the events, tasks, notes and emails needed to answer you or make them searchable.',
  },
  {
    name: 'ElevenLabs',
    receives: 'Live meeting audio on paid plans, and replies ScholarCal reads aloud.',
  },
  {
    name: 'Anthropic',
    receives: 'Details of a meeting your agent is arranging.',
  },
  {
    name: 'Supadata',
    receives: 'Links to YouTube videos you ask ScholarCal to summarize.',
  },
]

export const AI_PERMISSION_REQUIRED_CODE = 'AI_PERMISSION_REQUIRED'
export const AI_PERMISSION_REQUIRED_MESSAGE =
  'AI features are off for your account, so nothing was sent. You can turn them on in Settings.'
