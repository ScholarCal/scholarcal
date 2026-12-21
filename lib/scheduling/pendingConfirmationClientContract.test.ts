import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const webAssistant = readFileSync(
  join(process.cwd(), 'src/components/chat/AIChat.tsx'),
  'utf8',
)
const mobileAssistant = readFileSync(
  join(process.cwd(), 'mobile/src/screens/AssistantScreen.tsx'),
  'utf8',
)

describe('assistant confirmation retry identity', () => {
  it('REPORT-IDEMPOTENCY-UI-01: web proposals and conflicts reuse their scheduling command', () => {
    expect(webAssistant).toContain('commandId: scheduleCommandId')
    expect(webAssistant).toContain('command_id: pendingProposal.commandId')
    expect(webAssistant).toContain('command_id: pendingConflict.commandId')
  })

  it('REPORT-IDEMPOTENCY-UI-02: mobile persists the proposal command before a retry', () => {
    expect(mobileAssistant).toContain('pendingCommandId: intent ? scheduleCommandId : undefined')
    expect(mobileAssistant).toContain('pendingConfirmationCommandId(message.pendingCommandId)')
    expect(mobileAssistant).toContain('command_id: commandId')
  })

  it('REPORT-SESSION-01: web reuses one persisted conversation ID for the request and saved turns', () => {
    expect(webAssistant).toContain("const CHAT_SESSION_KEY = 'scholarcal.assistant.session_id'")
    // Session id must resolve synchronously (ref, not state) so the first
    // user/assistant exchange cannot mint divergent session ids.
    expect(webAssistant).toContain('const resolvedSessionId = ensureSessionId()')
    expect(webAssistant).toContain('sessionIdRef.current = sessionId')
    // AST-031: the same id is the server conversation the turn is read from.
    expect(webAssistant).toContain('conversation_id: resolvedSessionId')
    expect(webAssistant).toContain("append('user', visibleMessage, undefined, resolvedSessionId)")
  })

  it('REPORT-SESSION-02: mobile reuses a user-scoped persisted conversation ID', () => {
    // AST-031: the id lives under a user-scoped key and is the server
    // conversation every turn is sent to (see mobile/src/lib/chatSessions.ts).
    expect(mobileAssistant).toContain('initialConversationId(localStorage, user?.id)')
    expect(mobileAssistant).toContain('localStorage.setItem(conversationStorageKey(user?.id), conversationId)')
    expect(mobileAssistant).toMatch(/scheduleRequestBody\(\{[\s\S]*?conversationId,/)
  })
})
