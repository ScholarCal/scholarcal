import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, History, LoaderCircle, Mic, Send, Square, SquarePen, Trash2, X } from 'lucide-react'
import type { AssistantMessage } from '../types'
import { readTimeOptions, showsTimeOptions } from '../lib/assistantTimeOptions'
import { RobotStudio } from '../../../src/components/robot/RobotStudio'
import { InvitationInbox } from '../../../src/components/notifications/InvitationInbox'
import { ApiError, apiJson, deleteJson, patchJson, postJson } from '../lib/api'
import { readCache, scopedCacheKey, writeCache } from '../lib/cache'
import { recorderSupported, startAudioRecorder, type ActiveRecorder } from '../lib/audioRecorder'
import { transcribeAudio } from '../lib/voice'
import { formatElapsed, type MeetingRecorder } from '../hooks/useMeetingRecorder'
import { OfflineBanner } from '../components/OfflineBanner'
import { ModalSheet } from '../components/ModalSheet'
import {
  conversationStorageKey, initialConversationId, messagesFromServer, scheduleRequestBody, threadDate, threadTitle,
  type ChatThread, type PendingState, type StoredChatMessage,
} from '../lib/chatSessions'
import { PlanLimitNotice } from '../components/PlanLimitNotice'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { useMobileAuth } from '../AuthContext'
import { parseUsageLimitPayload, type UsageLimitPayload } from '../../../lib/billing/usageLimit'
import { pendingConfirmationCommandId } from '../../../lib/scheduling/pendingConfirmationCommand'
import { summarizeCompletedWorkflowBatch } from '../../../lib/scheduling/workflowBatchSummary'
import { PICK_ANOTHER_TIME_MESSAGE, confirmAllRequestBody, readConflictProposalCard } from '../../../lib/assistant/conflictProposalCard'

const STARTERS = [
  'Plan my afternoon',
  'Schedule a study block tomorrow',
  'Draft an email reply to my professor',
  'Record this meeting and take notes',
]

const NOTE_INTENT = /^(?:take a note|note that|note:|write (?:this |that )?down|remember (?:that|this))\b[:,]?\s*/i

// The server dispatches confirm_all asynchronously and only reports the
// terminal outcome on a later poll — there is no server push. A batch that
// never reaches a terminal status (a dropped dispatcher kick, a cold worker)
// must not poll this screen silently forever with no visible change, so
// polling gives up after this many attempts and tells the user instead.
const WORKFLOW_POLL_INTERVAL_MS = 3_000
const WORKFLOW_POLL_MAX_ATTEMPTS = 20

function plainTextNoteDocument(value: string) {
  const lines = value.replace(/\r\n?/g, '\n').split('\n')
  return {
    type: 'doc',
    content: lines.map((line) => ({
      type: 'paragraph',
      ...(line ? { content: [{ type: 'text', text: line }] } : {}),
    })),
  }
}

function assistantText(data: Record<string, unknown>) {
  if (typeof data.assistant_message === 'string' && data.assistant_message.trim()) return data.assistant_message
  if (typeof data.message === 'string' && data.message.trim()) return data.message
  if (data.stage === 'workflow') return 'I created a workflow for that request. You can monitor its steps here.'
  return 'ScholarCal returned a response without a verified action receipt.'
}

export function AssistantScreen({ onOpenSubscriptions, prefill, recorder, onClose, focusComposer }: { onOpenSubscriptions: () => void; prefill?: string; recorder: MeetingRecorder; onClose?: () => void; focusComposer?: boolean }) {
  const online = useOnlineStatus()
  const { user } = useMobileAuth()
  const cacheKey = scopedCacheKey(user?.id ?? 'anonymous', 'assistant_messages')
  const cached = readCache<AssistantMessage[]>(cacheKey)
  const [messages, setMessages] = useState<AssistantMessage[]>(cached?.data ?? [])
  const [input, setInput] = useState(prefill ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [usageLimit, setUsageLimit] = useState<UsageLimitPayload | null>(null)
  const [dictating, setDictating] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const dictationRef = useRef<ActiveRecorder | null>(null)
  const workflowPollTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const voiceReady = useMemo(() => recorderSupported(), [])
  const scrollRef = useRef<HTMLDivElement>(null)
  // AST-031: the server keeps the conversation; the phone keeps only its id
  // (and a cached copy of the open chat for offline viewing).
  const initialConversation = useMemo(() => initialConversationId(localStorage, user?.id), [user?.id])
  const [conversationId, setConversationId] = useState(initialConversation.id)
  const [chatsOpen, setChatsOpen] = useState(false)
  const [threads, setThreads] = useState<ChatThread[] | null>(null)
  const [threadsError, setThreadsError] = useState<string | null>(null)
  const [confirmClearAll, setConfirmClearAll] = useState(false)

  useEffect(() => {
    try { localStorage.setItem(conversationStorageKey(user?.id), conversationId) } catch { /* storage unavailable */ }
  }, [user?.id, conversationId])

  useEffect(() => { writeCache(cacheKey, messages); scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' }) }, [cacheKey, messages])

  const loadConversation = async (id: string) => {
    const data = await apiJson<{ messages?: StoredChatMessage[]; pending_state?: PendingState }>(
      `/api/assistant/history?limit=200&session_id=${encodeURIComponent(id)}`,
    )
    return { rows: data.messages ?? [], pending: data.pending_state ?? null }
  }

  // On launch, show the server's copy of the open chat. The first launch after
  // updating from a build that kept chats only on the phone copies that chat's
  // recent messages up, so it carries on instead of vanishing.
  useEffect(() => {
    if (!online) return
    let cancelled = false
    void (async () => {
      try {
        const { rows, pending } = await loadConversation(conversationId)
        if (cancelled) return
        if (rows.length > 0) { setMessages(messagesFromServer(rows, pending)); return }
        if (initialConversation.fromOldBuild && messages.length > 0) {
          for (const message of messages.slice(-24)) {
            await postJson('/api/assistant/history', { role: message.role, content: message.content, session_id: conversationId }).catch(() => undefined)
          }
        }
      } catch { /* keep the cached copy */ }
    })()
    return () => { cancelled = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** Saves a message the phone produced itself (a note, a confirm result) into the chat. */
  const persist = (role: 'user' | 'assistant', content: string, id = conversationId) => {
    void postJson('/api/assistant/history', { role, content, session_id: id }).catch(() => undefined)
  }

  /** The card the chat was waiting on is answered; a reopened chat must not show it again. */
  const clearPendingState = () => {
    void patchJson('/api/assistant/history', { session_id: conversationId, pending_state: null }).catch(() => undefined)
  }

  const resetChatState = () => {
    Object.values(workflowPollTimers.current).forEach(clearTimeout)
    workflowPollTimers.current = {}
    setMessages([]); setInput(''); setError(null); setUsageLimit(null)
  }

  const startNewChat = () => {
    if (busy) return
    resetChatState()
    setConversationId(crypto.randomUUID())
    setChatsOpen(false)
  }

  const openChats = async () => {
    setChatsOpen(true); setConfirmClearAll(false); setThreadsError(null)
    try {
      const data = await apiJson<{ threads?: ChatThread[] }>('/api/assistant/history?view=threads&limit=50')
      setThreads((data.threads ?? []).filter((thread) => thread.session_id !== 'legacy'))
    } catch (cause) {
      setThreadsError(cause instanceof Error ? cause.message : 'Could not load your chats.')
    }
  }

  const openChat = async (id: string) => {
    if (busy) return
    setChatsOpen(false)
    if (id === conversationId) return
    resetChatState()
    setConversationId(id)
    try {
      const { rows, pending } = await loadConversation(id)
      setMessages(messagesFromServer(rows, pending))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open that chat.')
    }
  }

  const deleteChat = async (id: string) => {
    setThreadsError(null)
    try {
      await deleteJson(`/api/assistant/history?session_id=${encodeURIComponent(id)}`)
      setThreads((current) => (current ?? []).filter((thread) => thread.session_id !== id))
      if (id === conversationId) { resetChatState(); setConversationId(crypto.randomUUID()) }
    } catch (cause) {
      setThreadsError(cause instanceof Error ? cause.message : 'Could not delete that chat.')
    }
  }

  const clearAllChats = async () => {
    if (!confirmClearAll) { setConfirmClearAll(true); return }
    setThreadsError(null)
    try {
      await deleteJson('/api/assistant/history?all=true')
      setThreads([]); setConfirmClearAll(false)
      resetChatState(); setConversationId(crypto.randomUUID())
    } catch (cause) {
      setThreadsError(cause instanceof Error ? cause.message : 'Could not clear your chats.')
    }
  }

  const send = async (text = input, options: { resolvesWorkflowOf?: string } = {}) => {
    const trimmed = text.trim()
    if (!trimmed || busy || !online) return
    const noteIntent = trimmed.match(NOTE_INTENT)
    if (noteIntent) {
      await captureNote(trimmed, trimmed.slice(noteIntent[0].length).trim() || trimmed)
      return
    }
    const scheduleCommandId = pendingConfirmationCommandId()
    const userMessage: AssistantMessage = { id: crypto.randomUUID(), role: 'user', content: trimmed }
    // "Pick another time" answers a proposal card: clear that card in the same
    // update so the stale `messages` snapshot cannot bring it back.
    const base = options.resolvesWorkflowOf
      ? messages.map((item) => item.id === options.resolvesWorkflowOf
        ? { ...item, pendingWorkflowId: undefined, workflowStatus: undefined, scheduleAnyway: undefined }
        : item)
      : messages
    const next = [...base, userMessage]
    setMessages(next); setInput(''); setBusy(true); setError(null)
    try {
      // AST-031: only the new message and the conversation id; the server
      // reads the earlier turns and saves this one.
      const data = await postJson<Record<string, unknown>>('/api/assistant/schedule', scheduleRequestBody({
        message: trimmed,
        conversationId,
        commandId: scheduleCommandId,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || undefined,
      }))
      const intent = (data.stage === 'proposed' || data.stage === 'availability_unverified') && data.intent && typeof data.intent === 'object'
        ? data.intent as Record<string, unknown>
        : undefined
      const conflictCard = readConflictProposalCard(data)
      const pendingWorkflowId = data.stage === 'batch_proposal' && typeof data.workflow_id === 'string'
        ? data.workflow_id
        : conflictCard?.workflowId
      setUsageLimit(null)
      setMessages([...next, {
        id: typeof data.message_id === 'string' ? data.message_id : crypto.randomUUID(), role: 'assistant', content: assistantText(data), pendingIntent: intent,
        pendingCommandId: intent ? scheduleCommandId : undefined,
        availabilityOverride: data.stage === 'availability_unverified',
        pendingWorkflowId,
        scheduleAnyway: Boolean(conflictCard),
        timeOptions: readTimeOptions(data),
      }])
    } catch (cause) {
      const reachedLimit = cause instanceof ApiError ? parseUsageLimitPayload(cause.payload) : null
      if (reachedLimit) setUsageLimit(reachedLimit)
      else setError(cause instanceof Error ? cause.message : 'The assistant could not respond.')
    }
    finally { setBusy(false) }
  }

  const captureNote = async (originalMessage: string, noteText: string) => {
    const userMessage: AssistantMessage = { id: crypto.randomUUID(), role: 'user', content: originalMessage }
    setMessages((current) => [...current, userMessage])
    setInput(''); setBusy(true); setError(null)
    try {
      const firstLine = noteText.split('\n')[0].trim()
      const title = firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine || 'Assistant note'
      await postJson('/api/notes', {
        title,
        content_json: plainTextNoteDocument(noteText),
        client_mutation_id: crypto.randomUUID(),
        tags: ['assistant'],
      })
      setUsageLimit(null)
      const reply = `Saved that as a note titled “${title}”. Find it any time in the Notes tab.`
      setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'assistant', content: reply }])
      persist('user', originalMessage); persist('assistant', reply)
    } catch (cause) {
      const reachedLimit = cause instanceof ApiError ? parseUsageLimitPayload(cause.payload) : null
      if (reachedLimit) setUsageLimit(reachedLimit)
      else setError(cause instanceof Error ? cause.message : 'I could not save that note.')
    } finally { setBusy(false) }
  }

  const confirm = async (message: AssistantMessage) => {
    if (!message.pendingIntent) return
    const commandId = pendingConfirmationCommandId(message.pendingCommandId)
    if (!message.pendingCommandId) {
      // Persist the generated fallback before sending so a response loss or app
      // restart cannot turn a retry of an older cached proposal into a new command.
      setMessages((current) => current.map((item) => item.id === message.id
        ? { ...item, pendingCommandId: commandId }
        : item))
    }
    setBusy(true); setError(null)
    try {
      const data = await postJson<Record<string, unknown>>('/api/assistant/confirm', {
        intent: message.pendingIntent,
        command_id: commandId,
        ...(message.availabilityOverride ? { availability_override: true } : {}),
      })
      setMessages((current) => [...current.map((item) => item.id === message.id
        ? { ...item, pendingIntent: undefined, pendingCommandId: undefined }
        : item), {
        id: crypto.randomUUID(), role: 'assistant', content: assistantText(data),
      }])
      persist('assistant', assistantText(data)); clearPendingState()
    } catch (cause) {
      const payload = cause instanceof ApiError ? cause.payload as Record<string, unknown> : null
      if (payload?.stage === 'availability_unverified') {
        setMessages((current) => current.map((item) => item.id === message.id ? { ...item, availabilityOverride: true } : item))
        setError(typeof payload.error === 'string' ? payload.error : 'Availability is unverified. Confirm again to override.')
      } else {
        setError(cause instanceof Error ? cause.message : 'Unable to confirm the change.')
      }
    }
    finally { setBusy(false) }
  }

  const dismiss = (id: string) => {
    setMessages((current) => current.map((item) => item.id === id
      ? { ...item, pendingIntent: undefined, pendingCommandId: undefined }
      : item))
    clearPendingState()
  }

  const clearWorkflowPollTimer = (workflowId: string) => {
    const timer = workflowPollTimers.current[workflowId]
    if (timer) { clearTimeout(timer); delete workflowPollTimers.current[workflowId] }
  }

  const resolveWorkflowMessage = (messageId: string, content: string) => {
    setMessages((current) => [
      ...current.map((item) => item.id === messageId
        ? { ...item, pendingWorkflowId: undefined, workflowStatus: undefined }
        : item),
      { id: crypto.randomUUID(), role: 'assistant', content },
    ])
    persist('assistant', content); clearPendingState()
  }

  // confirm_all only kicks off server-side dispatch; the outcome only shows up
  // on a later read. A batch that never reaches a terminal status (a dropped
  // dispatcher kick, a cold worker) must say so instead of leaving the
  // "Confirm" card sitting there with no visible change forever.
  const pollWorkflow = async (workflowId: string, messageId: string, attempt = 0) => {
    try {
      const data = await apiJson<{
        workflow?: { status?: string }
        steps?: Array<{ action?: string; status?: string; params?: Record<string, unknown> | null }>
      }>(`/api/assistant/workflow/${workflowId}`)
      const status = data.workflow?.status ?? 'running'

      if (status === 'completed' || status === 'failed' || status === 'cancelled') {
        clearWorkflowPollTimer(workflowId)
        resolveWorkflowMessage(messageId, status === 'completed'
          ? summarizeCompletedWorkflowBatch(data.steps ?? [])
          : status === 'failed'
            ? 'I could not finish adding those — one of the steps failed. Check the calendar for what did get added before retrying.'
            : 'That schedule was cancelled.')
        return
      }
      if (status === 'awaiting_confirmation' || status === 'awaiting_conflict_resolution') {
        clearWorkflowPollTimer(workflowId)
        resolveWorkflowMessage(messageId, 'One of those items needs a decision I can only show on the web app right now — open ScholarCal on the web to resolve it, then ask me again.')
        return
      }
    } catch {
      // Transient network hiccup — keep polling up to the attempt cap below
      // rather than giving up on a single failed read.
    }

    if (attempt + 1 >= WORKFLOW_POLL_MAX_ATTEMPTS) {
      clearWorkflowPollTimer(workflowId)
      setMessages((current) => current.map((item) => item.id === messageId ? { ...item, workflowStatus: 'delayed' } : item))
      return
    }
    workflowPollTimers.current[workflowId] = setTimeout(() => void pollWorkflow(workflowId, messageId, attempt + 1), WORKFLOW_POLL_INTERVAL_MS)
  }

  const confirmWorkflow = async (message: AssistantMessage) => {
    if (!message.pendingWorkflowId) return
    const workflowId = message.pendingWorkflowId
    setMessages((current) => current.map((item) => item.id === message.id ? { ...item, workflowStatus: 'confirming' } : item))
    setError(null)
    try {
      // AST-019: on a clashing proposal this is "Schedule anyway".
      await postJson(`/api/assistant/workflow/${workflowId}`, confirmAllRequestBody(message.scheduleAnyway === true))
      setMessages((current) => current.map((item) => item.id === message.id ? { ...item, workflowStatus: 'running' } : item))
      void pollWorkflow(workflowId, message.id)
    } catch (cause) {
      setMessages((current) => current.map((item) => item.id === message.id ? { ...item, workflowStatus: undefined } : item))
      setError(cause instanceof Error ? cause.message : 'Unable to confirm those events.')
    }
  }

  const dismissWorkflow = (message: AssistantMessage) => {
    if (!message.pendingWorkflowId) return
    const workflowId = message.pendingWorkflowId
    clearWorkflowPollTimer(workflowId)
    setMessages((current) => current.map((item) => item.id === message.id
      ? { ...item, pendingWorkflowId: undefined, workflowStatus: undefined }
      : item))
    clearPendingState()
    // Best-effort: leaving this uncancelled server-side just leaves a harmless
    // 'planning' row behind, which is the local UI the user already dismissed.
    void postJson(`/api/assistant/workflow/${workflowId}`, { action: 'cancel' }).catch(() => {})
  }

  // AST-019 "Pick another time": drop the clashing proposal and ask for a
  // time that does not overlap, as the owner's next message.
  const pickAnotherTime = (message: AssistantMessage) => {
    if (!message.pendingWorkflowId) return
    const workflowId = message.pendingWorkflowId
    clearWorkflowPollTimer(workflowId)
    // Best-effort, as in dismissWorkflow: an uncancelled 'planning' row is harmless.
    void postJson(`/api/assistant/workflow/${workflowId}`, { action: 'cancel' }).catch(() => {})
    void send(PICK_ANOTHER_TIME_MESSAGE, { resolvesWorkflowOf: message.id })
  }

  useEffect(() => () => {
    Object.values(workflowPollTimers.current).forEach(clearTimeout)
  }, [])

  const appendAssistant = (content: string) => {
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'assistant', content }])
    persist('assistant', content)
  }

  const toggleDictation = async () => {
    if (transcribing) return
    if (dictating) {
      setDictating(false); setTranscribing(true); setError(null)
      try {
        const audio = await dictationRef.current?.stop()
        dictationRef.current = null
        if (audio) {
          const transcript = await transcribeAudio(audio)
          setTranscribing(false)
          await send(transcript)
          return
        }
        throw new Error('No audio was captured. Try speaking again.')
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Voice capture failed.')
      } finally { setTranscribing(false) }
      return
    }
    setError(null)
    try {
      dictationRef.current = await startAudioRecorder()
      setDictating(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Microphone access was not granted.')
    }
  }

  // The recorder is shared with the Meetings screen, so starting here and
  // stopping there is one session rather than two that can both be running.
  const toggleMeetingRecording = async () => {
    const outcome = await recorder.toggle()
    if (outcome === 'started') appendAssistant('Meeting recording started. Tap the recording timer when you’re done and I’ll turn it into notes and action items.')
    if (outcome === 'stopped') appendAssistant('Meeting recording stopped. I’m generating the transcript, summary, and action items — check the Meetings tab in a minute.')
  }

  return <div className="screen-content assistant-screen">
    <InvitationInbox request={apiJson} identity={user?.id ?? null} />
    {!online ? <OfflineBanner savedAt={cached?.savedAt} /> : null}
    <header className="companion-chat-header" aria-label="ScholarCal conversation">
      {onClose ? <button className="icon-button" aria-label="Back to calendar" onClick={onClose}><ArrowLeft /></button> : <span />}
      {recorder.session && <button type="button" className="meeting-record-pill recording"
        disabled={recorder.busy} onClick={() => void toggleMeetingRecording()} aria-label="Stop meeting recording">
        {recorder.busy ? <LoaderCircle className="spin" /> : <Square />}
        {formatElapsed(recorder.elapsed)}
      </button>}
      <div className="chat-header-actions">
        <button className="icon-button" aria-label="Past chats" disabled={!online} onClick={() => void openChats()}><History /></button>
        <button className="icon-button" aria-label="New chat" disabled={busy} onClick={startNewChat}><SquarePen /></button>
      </div>
    </header>
    {chatsOpen ? <ModalSheet onClose={() => setChatsOpen(false)} labelledBy="chat-list-title">
      <div className="chat-list">
        <div className="chat-list-header">
          <h2 id="chat-list-title">Chats</h2>
          <button className="button compact secondary" onClick={startNewChat}><SquarePen /> New chat</button>
        </div>
        <p className="chat-list-note">Chats are kept until you delete them.</p>
        {threadsError ? <div className="notice error">{threadsError}</div> : null}
        {threads === null && !threadsError ? <p className="chat-list-note"><LoaderCircle className="spin" /> Loading…</p> : null}
        {threads?.length === 0 ? <p className="chat-list-note">No past chats.</p> : null}
        <ul>
          {(threads ?? []).map((thread) => <li key={thread.session_id} className={thread.session_id === conversationId ? 'current' : undefined}>
            <button className="chat-list-open" onClick={() => void openChat(thread.session_id)}>
              <strong>{threadTitle(thread)}</strong>
              <span>{threadDate(thread)} · {thread.last_message.replace(/\s+/g, ' ').slice(0, 90)}</span>
            </button>
            <button className="icon-button" aria-label={`Delete chat ${threadTitle(thread)}`} onClick={() => void deleteChat(thread.session_id)}><Trash2 /></button>
          </li>)}
        </ul>
        {threads && threads.length > 0 ? <button className={`button compact ${confirmClearAll ? 'danger' : 'secondary'} chat-list-clear`} onClick={() => void clearAllChats()}>
          <Trash2 /> {confirmClearAll ? 'Tap again to delete all chats' : 'Clear all chats'}
        </button> : null}
      </div>
    </ModalSheet> : null}
    {usageLimit ? <PlanLimitNotice limit={usageLimit} onDismiss={() => setUsageLimit(null)} onViewPlans={onOpenSubscriptions} /> : null}
    {/* The recorder's own limit and errors are separate from the chat's, and
        were rendered nowhere — denying the mic made Record do nothing at all. */}
    {recorder.usageLimit ? <PlanLimitNotice limit={recorder.usageLimit} onDismiss={recorder.dismissUsageLimit} onViewPlans={onOpenSubscriptions} /> : null}
    <div className="chat-messages" ref={scrollRef}>
      {messages.length === 0 ? <div className="assistant-welcome"><RobotStudio customizable={false} /><h2>What would you like to plan?</h2><p>I can schedule events, draft and send email, record meetings into notes with action items, and capture quick notes (“take a note…”) — just ask, or use the mic.</p><div className="starter-list">{STARTERS.map((starter) => <button key={starter} disabled={!online} onClick={() => starter.startsWith('Record') ? void toggleMeetingRecording() : void send(starter)}>{starter}</button>)}</div></div> : null}
      {messages.map((message) => <div key={message.id} className={`chat-row ${message.role}`}><div className="chat-bubble">{message.content}
        {message.pendingIntent ? <div className="confirm-card"><strong>{message.availabilityOverride ? 'Schedule without verified availability?' : 'Confirm this calendar change?'}</strong><div><button className="button compact secondary" disabled={busy} onClick={() => dismiss(message.id)}><X /> Dismiss</button><button className="button compact primary" disabled={busy || !online} onClick={() => void confirm(message)}><Check /> {message.availabilityOverride ? 'Schedule unverified' : 'Confirm'}</button></div></div> : null}
        {message.timeOptions?.length && showsTimeOptions(messages, message.id) ? <div className="time-options" role="group" aria-label="Pick a time">{message.timeOptions.map((option) => <button key={option.label} type="button" className="button compact secondary" disabled={busy || !online} onClick={() => void send(option.label)}>{option.label}</button>)}</div> : null}
        {message.pendingWorkflowId && !message.workflowStatus && message.scheduleAnyway ? <div className="confirm-card"><strong>This overlaps your calendar. Add it anyway?</strong><div><button className="button compact secondary" disabled={busy || !online} onClick={() => pickAnotherTime(message)}>Pick another time</button><button className="button compact primary" disabled={!online} onClick={() => void confirmWorkflow(message)}><Check /> Schedule anyway</button></div></div> : null}
        {message.pendingWorkflowId && !message.workflowStatus && !message.scheduleAnyway ? <div className="confirm-card"><strong>Add all of these to your calendar?</strong><div><button className="button compact secondary" onClick={() => dismissWorkflow(message)}><X /> Dismiss</button><button className="button compact primary" disabled={!online} onClick={() => void confirmWorkflow(message)}><Check /> Confirm all</button></div></div> : null}
        {message.workflowStatus === 'confirming' || message.workflowStatus === 'running' ? <div className="confirm-card"><LoaderCircle className="spin" /> {message.workflowStatus === 'confirming' ? 'Confirming…' : 'Adding your events…'}</div> : null}
        {message.workflowStatus === 'delayed' ? <div className="confirm-card"><strong>This is taking longer than expected.</strong><div><button className="button compact secondary" onClick={() => dismissWorkflow(message)}><X /> Dismiss</button><button
          className="button compact primary"
          disabled={!online}
          onClick={() => {
            if (!message.pendingWorkflowId) return
            setMessages((current) => current.map((item) => item.id === message.id ? { ...item, workflowStatus: 'running' } : item))
            void pollWorkflow(message.pendingWorkflowId, message.id, 0)
          }}
        ><Check /> Check again</button></div></div> : null}
      </div></div>)}
      {busy ? <div className="chat-row assistant"><div className="chat-bubble typing"><LoaderCircle className="spin" /> Working on it…</div></div> : null}
      {error || recorder.error ? <div className="notice error">{error ?? recorder.error}</div> : null}
    </div>
    <div className="chat-composer">
      <textarea rows={1} autoFocus={focusComposer} placeholder={online ? (dictating ? 'Listening… tap the mic to finish' : 'Ask ScholarCal…') : 'Reconnect to send a message'} disabled={!online} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }} />
      {voiceReady ? <button className={`icon-button mic-button ${dictating ? 'listening' : ''}`} aria-label={dictating ? 'Stop and send voice message' : 'Speak to ScholarCal'} disabled={!online || busy || transcribing} onClick={() => void toggleDictation()}>{transcribing ? <LoaderCircle className="spin" /> : <Mic />}</button> : null}
      <button className="icon-button primary-icon" aria-label="Send message" disabled={!online || busy || !input.trim()} onClick={() => void send()}><Send /></button>
    </div>
  </div>
}
