import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { initialConversationId, messagesFromServer, scheduleRequestBody, threadTitle } from './chatSessions'

const CHAT = '6f1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b'
const COMMAND = '1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9'

describe('server-owned chats on the phone (AST-031..032)', () => {
  it('sends only the new message and the conversation id', () => {
    const body = scheduleRequestBody({ message: 'Move gym', conversationId: CHAT, commandId: COMMAND, timezone: 'America/New_York' })
    expect(body).toEqual({ message: 'Move gym', conversation_id: CHAT, command_id: COMMAND, client_timezone: 'America/New_York' })
    expect(body).not.toHaveProperty('history')
  })

  it('the Ask screen no longer sends history', () => {
    const source = readFileSync(path.resolve(__dirname, '../screens/AssistantScreen.tsx'), 'utf8')
    expect(source).toContain('scheduleRequestBody(')
    expect(source).not.toMatch(/history:\s*messages/)
  })

  it('restores the Confirm card only for the reply the chat is still waiting on', () => {
    const messages = messagesFromServer([
      { id: 'u1', role: 'user', content: 'Gym at 5' },
      { id: 'a1', role: 'assistant', content: 'Add gym at 5?', metadata: { stage: 'proposed', intent: { title: 'Gym' }, command_id: COMMAND } },
      { id: 'a2', role: 'assistant', content: 'Add all?', metadata: { stage: 'batch_proposal', workflow_id: 'wf-1' } },
      { id: 's1', role: 'system', content: 'hidden' },
    ], { message_id: 'a2', stage: 'batch_proposal', workflow_id: 'wf-1' })
    expect(messages.map((message) => message.id)).toEqual(['u1', 'a1', 'a2'])
    expect(messages[1].pendingIntent).toBeUndefined()
    expect(messages[2].pendingWorkflowId).toBe('wf-1')
  })

  it('rebuilds a pending proposal with its command id', () => {
    const [message] = messagesFromServer([
      { id: 'a1', role: 'assistant', content: 'Add?', metadata: { stage: 'availability_unverified', intent: { title: 'Gym' }, command_id: COMMAND } },
    ], { message_id: 'a1' })
    expect(message).toMatchObject({ pendingIntent: { title: 'Gym' }, pendingCommandId: COMMAND, availabilityOverride: true })
  })

  it('keeps the chat that was open before the update', () => {
    const store = (entries: Record<string, string>) => ({ getItem: (key: string) => entries[key] ?? null })
    expect(initialConversationId(store({ 'scholarcal.mobile.assistant-session.u1': CHAT }), 'u1')).toEqual({ id: CHAT, fromOldBuild: true })
    expect(initialConversationId(store({ 'scholarcal.mobile.assistant-conversation.u1': CHAT }), 'u1')).toEqual({ id: CHAT, fromOldBuild: false })
    expect(initialConversationId(store({}), 'u1').fromOldBuild).toBe(false)
  })

  it('labels a chat by its title, else its last message', () => {
    expect(threadTitle({ session_id: CHAT, title: 'Plan Friday', created_at: '', last_message: 'x', last_role: 'assistant', message_count: 2 })).toBe('Plan Friday')
    expect(threadTitle({ session_id: CHAT, title: null, created_at: '', last_message: ' Added \n gym ', last_role: 'assistant', message_count: 2 })).toBe('Added gym')
  })
})
