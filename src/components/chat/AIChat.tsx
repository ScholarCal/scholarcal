'use client'

import { CreditHint } from '@/components/credits/Credits'
import { InvitationInbox } from '@/components/notifications/InvitationInbox'
import { HeldEmailsPanel } from './HeldEmailsPanel'

import { AssistantAttachmentContext } from '@/lib/assistant/requestContext'
import React, { useState, useEffect, useRef, type ReactNode } from 'react'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Textarea } from '../ui/textarea'
import { RobotFace } from '@/components/robot/RobotFace'
import { Send, Bot, Calendar, Check, X, BookOpen, Mail, Copy, ChevronDown, ChevronUp, Minus, Loader2, ExternalLink, Eraser, Mic, Volume2, VolumeX, Plus, AudioLines, Circle, Square, Paperclip } from 'lucide-react'
import type { ScheduleIntent, DraftEmailIntent, SendEmailIntent } from '../../../lib/scheduling/schema'
import {
  type ProposedBlock,
  type StudyPreferences,
  DEFAULT_PREFERENCES,
} from '../../../lib/planning/studyPlanner'
import type { ConferencingResult } from '../../../lib/integrations/types'
import type { ChatPanelState } from '../../hooks/useChatPanelState'
import {
  VoiceAssistantDialog,
  type VoiceInteractionMode,
  type VoicePlaybackEngine,
} from './VoiceAssistantDialog'
import { normalizeVoiceTranscript } from '@/lib/voice/parser'
import { createVADProcessor, type VADProcessor } from '@/lib/voice/vad'
import {
  getMeetingRecorderAction,
  getPrimaryChatAction,
  shouldAutoSubmitVoiceCapture,
  shouldUseSpokenReply,
  type VoiceCaptureAction,
} from './chatBarActions'
import { PlanLimitNotice } from '@/components/billing/PlanLimitNotice'
import { parseUsageLimitPayload, type UsageLimitPayload } from '@/lib/billing/usageLimit'
import { pendingConfirmationCommandId } from '@/lib/scheduling/pendingConfirmationCommand'
import { isScheduleRequest } from '@/lib/scheduleImport/proposal'
import { ScheduleReview, proposeSchedule } from '@/components/schedule/ScheduleReview'
import { ClashCard } from './ClashCard'
import type { Clash, Decision } from '@/lib/scheduling/clashChoices'
import { revealSteps, workflowReceipt } from '@/lib/assistant/workflowReceipt'
import { PICK_ANOTHER_TIME_MESSAGE, confirmAllRequestBody, readConflictProposalCard } from '@/lib/assistant/conflictProposalCard'
import { buildWorkflowCompletionMessage } from './workflowCompletion'
import { ReminderPickerCard, type ReminderPickerMeta } from './ReminderPickerCard'
import {
  isRecorderBackedCaptureActive,
  resolveRecordedMimeType,
  selectVoiceCaptureTransport,
  shouldStartBrowserSpeechRecognition,
} from './voiceCapturePolicy'
import {
  buildStudyBlockConfirmationRequest,
  type ConfirmableStudyBlock,
} from './studyBlockConfirmation'
import {
  ASSISTANT_MESSAGE_SENT_EVENT,
  ASSISTANT_PREFILL_EVENT,
  WALKTHROUGH_GREETING_EVENT,
  dispatchWalkthroughEvent,
} from '@/lib/onboarding/walkthrough/events'
import {
  CHAT_ATTACHMENT_ACCEPT,
  formatChatAttachmentSize,
  validateChatAttachments,
} from '@/lib/assistant/chatAttachments'
import { NegotiationStatusCard } from './NegotiationStatusCard'

// ── Types ─────────────────────────────────────────────────────────────────────

type Message = {
  role: 'user' | 'assistant'
  content: string       // passed to API as history
  display?: ReactNode   // rendered in UI; falls back to content if absent
  draftMeta?: DraftEmailIntent // serializable draft, so the card survives reload
  // Same reason as draftMeta: `display` is a ReactNode and is deliberately not
  // persisted, so a card that should survive a reload needs its own plain data.
  reminderMeta?: ReminderPickerMeta
}

function parseEmailList(value: string): string[] {
  return value
    .split(/[;,]/)
    .map((email) => email.trim())
    .filter(Boolean)
}

/** Reconstruct an email draft from persisted "To:/Subject:/body" content. */
function emailDraftFromContent(content: string): DraftEmailIntent | null {
  const subjectMatch = content.match(/^Subject:\s*(.+)$/m)
  if (!subjectMatch) return null
  const toMatch = content.match(/^To:\s*(.+)$/m)
  const bodyStart = content.indexOf('\n\n')
  const body = bodyStart >= 0 ? content.slice(bodyStart + 2).trim() : ''
  if (!body) return null
  return {
    action: 'draft_email',
    ...(toMatch ? { to: toMatch[1].trim() } : {}),
    subject: subjectMatch[1].trim(),
    body,
  } as DraftEmailIntent
}

type PendingProposal = {
  intent: ScheduleIntent
  commandId: string
  normalized?: { start_time_iso?: string; end_time_iso?: string }
  availabilityOverride?: boolean
}

type CreateScheduleIntent = Extract<ScheduleIntent, { action: 'create' }>

type SuggestedTime = {
  timezone?: string
  start: string
  end: string
  display: string
}

type PendingConflict = {
  intent: CreateScheduleIntent
  commandId: string
  message: string
  suggestedTime?: SuggestedTime
}

type WorkflowStepInfo = {
  id: string
  step_order: number
  action: string
  status: string
  params?: Record<string, unknown> | null
  result?: Record<string, unknown> | null
  error?: string | null
}

type PendingWorkflow = {
  workflowId: string
  status: string
  steps: WorkflowStepInfo[]
  awaitingStep: WorkflowStepInfo | null
  isBatchProposal?: boolean
  /** AST-019: the proposal clashes with the calendar; confirming adds it anyway. */
  clashes?: Clash[]
  scheduleAnyway?: boolean
}

type InboxProvider = 'google' | 'microsoft'
type CleanupMode = 'safe' | 'deep'

type ClarificationOption = {
  value: InboxProvider
  label: string
}

type PendingAutomationDraft = {
  prompt: string
  inboxProvider: InboxProvider
  cleanupMode: CleanupMode
  name: string
  steps: Array<{
    contract: string
    risk: string
    payload: Record<string, unknown>
  }>
}

const CHAT_LOCAL_CACHE_KEY = 'scholarcal.assistant.messages'
const CHAT_SESSION_KEY = 'scholarcal.assistant.session_id'
// The schedule API rejects non-UUID conversation ids, so this is enforced
// before every request.
const SESSION_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VOICE_TTS_ROUTE = '/api/voice/speak'
const VOICE_STT_ROUTE = '/api/voice/transcribe'

type AssistantSubmitOptions = {
  autoSpeakReply?: boolean
  attachments?: File[]
}

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null
  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null
}

function hasSpeechSynthesisSupport(): boolean {
  return typeof window !== 'undefined'
    && 'speechSynthesis' in window
    && typeof window.SpeechSynthesisUtterance !== 'undefined'
}

function hasMediaRecorderSupport(): boolean {
  return typeof window !== 'undefined'
    && typeof navigator !== 'undefined'
    && !!navigator.mediaDevices?.getUserMedia
    && typeof window.MediaRecorder !== 'undefined'
}

function getPreferredAudioMimeType(): string {
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') {
    return 'audio/webm'
  }

  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ]

  return candidates.find((candidate) => window.MediaRecorder.isTypeSupported(candidate)) ?? ''
}

function getSpeechRecognitionErrorMessage(error: string): string {
  switch (error) {
    case 'audio-capture':
      return 'Microphone access is unavailable.'
    case 'not-allowed':
      return 'Microphone permission was denied.'
    case 'network':
      return 'Speech recognition hit a network issue.'
    case 'no-speech':
      return 'No speech was detected. Try again.'
    default:
      return 'Voice capture failed. Please try again.'
  }
}

export interface AIChatProps {
  onEventConfirmed?: () => void
  // Panel collapse controls — provided by parent (page.tsx / useChatPanelState)
  panelState?: ChatPanelState
  onTogglePanel?: () => void
  onSetPanelState?: (s: ChatPanelState) => void
}

// ── Confirmed event badge — green, no buttons ─────────────────────────────────

function ConfirmedEventBadge({
  title,
  startTime,
  message,
  conferencing,
}: {
  title: string
  startTime: string
  message: string
  conferencing: ConferencingResult
}) {
  return (
    <div className="space-y-2 rounded-lg border border-green-100 bg-green-50 p-3 text-sm text-green-900 dark:border-green-900/50 dark:bg-green-950 dark:text-green-200">
      <div className="flex items-center gap-2">
        <Check className="h-4 w-4 flex-shrink-0" />
        <span>{message}</span>
      </div>
      {conferencing.type === 'meet' && conferencing.status === 'success' && conferencing.conferenceLink && (
        <a
          href={conferencing.conferenceLink}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-md bg-[#1A73E8] px-3 py-1 text-[13px] font-medium text-white"
        >
          📹 Join Meet
        </a>
      )}
      {conferencing.type === 'meet' && conferencing.status === 'pending' && (
        <div className="text-xs text-muted-foreground">⏳ Meet link generating...</div>
      )}
      {conferencing.type === 'meet' && conferencing.status === 'failed' && (
        <div className="text-xs text-muted-foreground">⚠ Meet link unavailable</div>
      )}
      {conferencing.type === 'teams' && conferencing.status === 'success' && conferencing.conferenceLink && (
        <a
          href={conferencing.conferenceLink}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-md bg-[#6264A7] px-3 py-1 text-[13px] font-medium text-white"
        >
          Join Teams Meeting
        </a>
      )}
      {conferencing.type === 'teams' && conferencing.status === 'failed' && (
        <div className="text-xs text-muted-foreground">⚠ Teams link unavailable</div>
      )}
      {conferencing.type === 'zoom' && conferencing.status === 'failed' && (
        <div className="text-xs text-muted-foreground">⚠ Zoom meeting creation is still in progress</div>
      )}
    </div>
  )
}

// ── Conflict badge — amber, message only (buttons live in the conflict card) ──

function ConflictBadge({ message }: { message: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg px-3 py-2 bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200 text-sm">
      <span className="flex-shrink-0">⚠</span>
      <span>{message}</span>
    </div>
  )
}

// ── Workflow progress card — multi-step execution tracker ────────────────────

function humanizeAction(action: string): string {
  const labels: Record<string, string> = {
    check_availability: 'Check availability',
    resolve_contact: 'Resolve contact',
    create_event: 'Create event',
    add_conferencing: 'Add meeting link',
    send_email: 'Send email',
    draft_email: 'Draft email',
    update_event: 'Update event',
    cancel_event: 'Cancel event',
    study_plan: 'Study plan',
    study_blocks: 'Study blocks',
    mcp_tool_call: 'Run connected tool',
  }
  return labels[action] ?? action
}

function mcpStepResultText(result: Record<string, unknown> | null | undefined): string | null {
  if (!result || !result.output || typeof result.output !== 'object') return null
  const output = result.output as { content?: Array<{ type?: unknown; text?: unknown }>; structuredContent?: unknown }
  const text = output.content?.find((item) => item.type === 'text' && typeof item.text === 'string')?.text
  if (typeof text === 'string' && text.trim()) return text.slice(0, 1000)
  if (output.structuredContent !== undefined) {
    try { return JSON.stringify(output.structuredContent).slice(0, 1000) } catch { return 'Tool returned structured data.' }
  }
  return 'Tool call completed.'
}

function WorkflowProgressCard({
  workflow,
  onConfirm,
  onSkip,
  onCancel,
  onResolveConflict,
  onScheduleAnyway,
  onPickAnotherTime,
  disabled = false,
  readOnly = false,
  reveal = false,
}: {
  reveal?: boolean
  workflow: PendingWorkflow
  onConfirm?: (stepId: string) => void
  onScheduleAnyway?: (decisions?: Decision[]) => void
  onPickAnotherTime?: () => void
  onSkip?: (stepId: string) => void
  onCancel?: () => void
  onResolveConflict?: (stepId: string, resolution: 'use_suggested' | 'force' | 'skip') => void
  disabled?: boolean
  /**
   * Render the state without any action buttons.
   *
   * A copy of this card is appended into the message history so the transcript
   * keeps a record, while the live copy renders from `pendingWorkflow` below
   * the thread. The history copy used to be handed `() => {}` for every
   * callback and nothing for onResolveConflict, so it showed a full set of
   * buttons — "Schedule anyway", "Skip this item", "Cancel workflow" — that
   * silently did nothing when clicked, right next to an identical live card
   * whose buttons worked. Buttons that cannot act must not be drawn.
   */
  readOnly?: boolean
}) {
  const [choices, setChoices] = useState<Record<number, boolean>>({})
  const [shown, setShown] = useState(1)
  useEffect(() => {
    if (reveal) return revealSteps(workflow.steps.length, setShown)
  }, [reveal, workflow.steps.length])
  const conflictInfo = workflow.awaitingStep?.status === 'awaiting_conflict_resolution'
    ? (workflow.awaitingStep.result as {
      conflicts?: Array<{ title: string; start_time: string; end_time: string }>
      suggestedTime?: { start: string; end: string; display: string } | null
    } | null)
    : null
  return (
    <div className="space-y-2 rounded-lg border bg-card p-3 text-sm">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground uppercase tracking-wider">
        <Bot className="h-3 w-3" />
        {workflow.isBatchProposal ? 'Proposed schedule' : 'Workflow'}
        {workflow.isBatchProposal && <span className="text-amber-600 normal-case tracking-normal">{workflow.scheduleAnyway ? 'Overlaps your calendar' : 'Awaiting confirmation'}</span>}
        {workflow.status === 'completed' && <span className="text-green-600">Complete</span>}
        {workflow.status === 'failed' && <span className="text-red-600">Failed</span>}
        {workflow.status === 'cancelled' && <span className="text-muted-foreground">Cancelled</span>}
      </div>

      <div className="space-y-1.5">
        {workflow.steps.slice(0, reveal ? shown : undefined).map((step) => {
          const mcpResult = step.action === 'mcp_tool_call' && step.status === 'completed'
            ? mcpStepResultText(step.result)
            : null
          return (
            <div key={step.id} className="text-xs">
              <div className="flex items-center gap-2">
                {step.status === 'completed' && <Check className="h-3 w-3 text-green-500 flex-shrink-0" />}
                {step.status === 'running' && <Loader2 className="h-3 w-3 animate-spin text-blue-500 flex-shrink-0" />}
                {step.status === 'awaiting_confirmation' && <span className="text-amber-500 flex-shrink-0">⏳</span>}
                {step.status === 'awaiting_conflict_resolution' && <span className="text-amber-500 flex-shrink-0">⚠</span>}
                {step.status === 'pending' && <span className="text-muted-foreground flex-shrink-0">○</span>}
                {step.status === 'failed' && <X className="h-3 w-3 text-red-500 flex-shrink-0" />}
                {step.status === 'skipped' && <span className="text-muted-foreground flex-shrink-0">—</span>}
                <span className={step.status === 'pending' ? 'text-muted-foreground' : ''}>{humanizeAction(step.action)}</span>
                {step.status === 'failed' && step.error && <span className="text-red-500 truncate ml-1">({step.error})</span>}
              </div>
              {step.action === 'create_event' && typeof step.params?.title === 'string' && (
                <div className="ml-5 text-[11px] text-muted-foreground">
                  {step.params.title}
                  {typeof step.params.date === 'string' ? ` · ${step.params.date}` : ''}
                  {typeof step.params.end_date === 'string' && step.params.end_date !== step.params.date ? ` through ${step.params.end_date}` : ''}
                  {typeof step.params.start_time === 'string' && typeof step.params.end_time === 'string'
                    ? ` · ${step.params.start_time}–${step.params.end_time}`
                    : step.params.all_day === true ? ' · All day' : ''}
                </div>
              )}
              {step.action === 'send_email' && step.status === 'awaiting_confirmation' && (
                // The Confirm button sends this email, so show what it sends (SEC-013).
                <div className="ml-5 mt-1 space-y-0.5 rounded bg-muted/50 p-2 text-[11px] text-muted-foreground">
                  <div>To: {Array.isArray(step.params?.to) && step.params.to.length > 0 ? (step.params.to as string[]).join(', ') : 'the contact found in the step before'}</div>
                  {typeof step.params?.subject === 'string' && <div>Subject: {step.params.subject}</div>}
                  {typeof step.params?.body === 'string' && <pre className="max-h-32 overflow-auto whitespace-pre-wrap font-sans">{step.params.body}</pre>}
                </div>
              )}
              {mcpResult && <pre className="ml-5 mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 text-[11px] text-muted-foreground">{mcpResult}</pre>}
            </div>
          )
        })}
      </div>

      {!readOnly && workflow.awaitingStep && conflictInfo && (
        <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-2 dark:border-amber-700 dark:bg-amber-950/40">
          <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-300">
            <span>⚠</span>
            Schedule conflict on &quot;{humanizeAction(workflow.awaitingStep.action)}&quot;
          </div>
          {conflictInfo.conflicts && conflictInfo.conflicts.length > 0 && (
            <div className="text-xs text-amber-800 dark:text-amber-200">
              Conflicts with {conflictInfo.conflicts.map((c) => `"${c.title}"`).join(', ')}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {conflictInfo.suggestedTime && (
              <Button
                type="button"
                size="sm"
                className="h-7 text-xs"
                disabled={disabled}
                onClick={() => onResolveConflict?.(workflow.awaitingStep!.id, 'use_suggested')}
              >
                Reschedule ? {conflictInfo.suggestedTime.display}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300"
              disabled={disabled}
              onClick={() => onResolveConflict?.(workflow.awaitingStep!.id, 'force')}
            >
              Confirm
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={disabled}
              onClick={() => onResolveConflict?.(workflow.awaitingStep!.id, 'skip')}
            >
              Skip this item
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-xs text-destructive"
              disabled={disabled}
              onClick={() => onCancel?.()}
            >
              Cancel workflow
            </Button>
          </div>
        </div>
      )}

      {!readOnly && workflow.awaitingStep && !conflictInfo && (
        <div className="flex gap-2 pt-2 border-t">
          <Button
            type="button"
            size="sm"
            className="h-7 text-xs"
            disabled={disabled}
            onClick={() => onConfirm?.(workflow.awaitingStep!.id)}
          >
            Confirm: {humanizeAction(workflow.awaitingStep.action)}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={disabled}
            onClick={() => onSkip?.(workflow.awaitingStep!.id)}
          >
            Skip
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-xs text-destructive"
            disabled={disabled}
            onClick={() => onCancel?.()}
          >
            Cancel
          </Button>
        </div>
      )}

      {!readOnly && workflow.clashes?.map(({ index, description, slot }) => (
        <ClashCard key={index} description={description} slot={slot} disabled={disabled} choice={choices[index]}
          onConfirm={() => setChoices(prev => ({ ...prev, [index]: false }))}
          onReschedule={() => slot ? setChoices(prev => ({ ...prev, [index]: true })) : onPickAnotherTime?.()} />
      ))}
      {!readOnly && workflow.isBatchProposal && workflow.scheduleAnyway && (
        <div className="flex flex-wrap gap-2 pt-2 border-t">
          <Button
            type="button"
            size="sm"
            className="h-7 text-xs"
            disabled={disabled || workflow.clashes?.some(c => choices[c.index] === undefined)}
            onClick={() => onScheduleAnyway?.(workflow.clashes?.map(({index, description, slot}) =>
              ({ index, description, ...(choices[index] ? { slot } : {}) })))}
          >
            {workflow.clashes?.length ? 'Apply choices' : 'Schedule anyway'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={disabled}
            onClick={() => onPickAnotherTime?.()}
          >
            Pick another time
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-xs text-destructive"
            disabled={disabled}
            onClick={() => onCancel?.()}
          >
            Cancel
          </Button>
        </div>
      )}

      {!readOnly && workflow.isBatchProposal && !workflow.scheduleAnyway && (
        <div className="flex gap-2 pt-2 border-t">
          <Button
            type="button"
            size="sm"
            className="h-7 text-xs"
            disabled={disabled}
            onClick={() => onConfirm?.('all')}
          >
            Confirm entire schedule
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-xs text-destructive"
            disabled={disabled}
            onClick={() => onCancel?.()}
          >
            Cancel
          </Button>
        </div>
      )}
    </div>
  )
}

// ── Study plan summary — rendered once in history when blocks are proposed ────

function StudyPlanSummary({ blocks }: { blocks: ConfirmableStudyBlock[] }) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium">Study plan — {blocks.length} block{blocks.length !== 1 ? 's' : ''} proposed:</div>
      {blocks.map((b, i) => (
        <div key={i} className="text-xs text-muted-foreground">
          <div className="font-medium text-foreground/90">{b.title}</div>
          <div>{b.start_time_iso.slice(0, 10)} · {b.start_time_iso.slice(11, 16)}–{b.end_time_iso.slice(11, 16)}</div>
          {b.estimate_assumption ? <div>{b.estimate_assumption}</div> : null}
        </div>
      ))}
    </div>
  )
}

// ── Email draft card — saves provider drafts, never auto-sends ────────────────

type EmailDraftStatus = 'idle' | 'saving' | 'saved' | 'sending' | 'sent' | 'error' | 'scope_required'

type MailProviderCaps = { connected: boolean; canSend: boolean; canDraft: boolean }
type MailProviders = { google: MailProviderCaps; microsoft: MailProviderCaps }

function EmailDraftCard({ draft }: { draft: DraftEmailIntent }) {
  const [toField, setToField] = useState(draft.to ?? '')
  const [subject, setSubject] = useState(draft.subject)
  const [body, setBody] = useState(draft.body)
  const [copied, setCopied] = useState(false)
  const [draftStatus, setDraftStatus] = useState<EmailDraftStatus>('idle')
  const [draftError, setDraftError] = useState('')
  const [upgradeUrl, setUpgradeUrl] = useState('')
  const [attachments, setAttachments] = useState<Array<{ filename: string; mimeType: string; contentBase64: string; size: number }>>([])
  const [providers, setProviders] = useState<MailProviders | null>(null)
  const [sentVia, setSentVia] = useState<'google' | 'microsoft' | null>(null)
  const attachInputRef = useRef<HTMLInputElement>(null)

  // Only offer the mail accounts the user actually has connected.
  useEffect(() => {
    let alive = true
    fetch('/api/mail/providers', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d) setProviders(d as MailProviders) })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  const handleAttachFiles = async (files: FileList | null) => {
    if (!files) return
    const read = await Promise.all(Array.from(files).map((file) => new Promise<{ filename: string; mimeType: string; contentBase64: string; size: number }>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const result = reader.result as string
        // data URL: strip the "data:<mime>;base64," prefix
        resolve({ filename: file.name, mimeType: file.type || 'application/octet-stream', contentBase64: result.split(',')[1] ?? '', size: file.size })
      }
      reader.onerror = () => reject(new Error('read failed'))
      reader.readAsDataURL(file)
    })))
    setAttachments((prev) => [...prev, ...read])
  }

  const handleCopy = async () => {
    const parts: string[] = [
      ...(toField.trim() ? [`To: ${toField.trim()}`] : []),
      `Subject: ${subject}`,
      '',
      body,
    ]
    await navigator.clipboard.writeText(parts.join('\n'))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleSaveDraft = async (provider: 'google' | 'microsoft') => {
    const to = parseEmailList(toField)
    if (to.length === 0) {
      setDraftStatus('error')
      setDraftError('Add at least one recipient before saving this draft.')
      return
    }

    setDraftStatus('saving')
    setDraftError('')

    try {
      const res = await fetch('/api/mail/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          provider,
          to,
          cc: [],
          bcc: [],
          subject,
          body,
          ...(attachments.length > 0
            ? { attachments: attachments.map(({ filename, mimeType, contentBase64 }) => ({ filename, mimeType, contentBase64 })) }
            : {}),
        }),
      })

      const data = await res.json()

      if (
        data.upgradeUrl &&
        (data.error === 'scope_required' || data.error === 'auth_reconnect_required')
      ) {
        setDraftStatus('scope_required')
        setUpgradeUrl(data.upgradeUrl)
        setDraftError(data.message ?? 'Mail permission required.')
        return
      }

      if (!res.ok) {
        setDraftStatus('error')
        setDraftError(data.message ?? data.error ?? 'Failed to save draft.')
        return
      }

      setDraftStatus('saved')
    } catch {
      setDraftStatus('error')
      setDraftError('Network error.')
    }
  }

  const handleSend = async (provider: 'google' | 'microsoft') => {
    const to = parseEmailList(toField)
    if (to.length === 0) {
      setDraftStatus('error')
      setDraftError('Add at least one recipient before sending.')
      return
    }
    setDraftStatus('sending')
    setDraftError('')
    try {
      const res = await fetch('/api/mail/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          provider,
          to,
          cc: [],
          bcc: [],
          subject,
          body,
          ...(attachments.length > 0
            ? { attachments: attachments.map(({ filename, mimeType, contentBase64 }) => ({ filename, mimeType, contentBase64 })) }
            : {}),
        }),
      })
      const data = await res.json()
      if (data.upgradeUrl && (data.error === 'scope_required' || data.error === 'auth_reconnect_required')) {
        setDraftStatus('scope_required')
        setUpgradeUrl(data.upgradeUrl)
        setDraftError(data.message ?? 'Mail permission required.')
        return
      }
      if (!res.ok) {
        setDraftStatus('error')
        setDraftError(data.message ?? data.error ?? 'Failed to send.')
        return
      }
      setSentVia(provider)
      setDraftStatus('sent')
    } catch {
      setDraftStatus('error')
      setDraftError('Network error.')
    }
  }

  return (
    <div className="border border-border rounded-lg p-3 bg-muted/40 space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <Mail className="h-3 w-3" />
          Email Draft
        </div>
        <Button size="sm" variant="outline" onClick={handleCopy} className="h-7 gap-1 text-xs">
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copied!' : 'Copy'}
        </Button>
      </div>
      <div className="space-y-2 border-t border-border pt-2">
        <Input
          value={toField}
          onChange={(event) => {
            setToField(event.target.value)
            if (draftStatus === 'saved') setDraftStatus('idle')
          }}
          placeholder="Recipient email"
          aria-label="Draft recipient"
          className="h-8 text-xs"
        />
        <Input
          value={subject}
          onChange={(event) => {
            setSubject(event.target.value)
            if (draftStatus === 'saved') setDraftStatus('idle')
          }}
          placeholder="Subject"
          aria-label="Draft subject"
          className="h-8 text-xs font-medium"
        />
        <Textarea
          value={body}
          onChange={(event) => {
            setBody(event.target.value)
            if (draftStatus === 'saved') setDraftStatus('idle')
          }}
          placeholder="Write your email..."
          aria-label="Draft body"
          rows={8}
          className="min-h-40 resize-y text-sm"
        />
      </div>

      {/* Attachments */}
      <input
        ref={attachInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => { void handleAttachFiles(e.target.files); e.target.value = '' }}
      />
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-t border-border pt-2">
          {attachments.map((att, idx) => (
            <span key={idx} className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px]">
              <Paperclip className="h-3 w-3" />
              <span className="max-w-[140px] truncate">{att.filename}</span>
              <button
                type="button"
                onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                className="text-muted-foreground hover:text-foreground"
                aria-label={`Remove ${att.filename}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      {draftStatus === 'idle' && (
        <button
          type="button"
          onClick={() => attachInputRef.current?.click()}
          className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
        >
          <Paperclip className="h-3 w-3" /> Attach a file
        </button>
      )}

      {/* Send / draft actions — only the connected mail accounts, only when a
          recipient is known. "Send via …" sends immediately; "Save … draft"
          saves a provider draft you can finish later. */}
      {toField.trim() && (draftStatus === 'idle' || draftStatus === 'error') && (
        <div className="flex flex-col gap-2 border-t border-border pt-2">
          {(['google', 'microsoft'] as const).map((prov) => {
            const caps = providers?.[prov]
            if (!caps?.connected) return null
            const label = prov === 'google' ? 'Gmail' : 'Outlook'
            return (
              <div key={prov} className="flex flex-wrap gap-2">
                {/* Show both actions for any connected account; if a specific
                    scope (send vs draft) isn't granted, the request returns
                    scope_required and the card shows a Connect link. */}
                <Button size="sm" variant="default" onClick={() => handleSend(prov)} className="h-6 gap-1 text-[11px]">
                  <Send className="h-3 w-3" /> Send via {label}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => handleSaveDraft(prov)} className="h-6 gap-1 text-[11px]">
                  Save {label} draft
                </Button>
              </div>
            )
          })}
          {providers && !providers.google.connected && !providers.microsoft.connected && (
            <span className="text-[11px] text-muted-foreground">Connect Gmail or Outlook in Settings to send or draft.</span>
          )}
          {!providers && <span className="text-[11px] text-muted-foreground">Checking connected accounts…</span>}
        </div>
      )}
      {draftStatus === 'saving' && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground border-t border-border pt-2">
          <Loader2 className="h-3 w-3 animate-spin" /> Saving draft...
        </div>
      )}
      {draftStatus === 'sending' && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground border-t border-border pt-2">
          <Loader2 className="h-3 w-3 animate-spin" /> Sending...
        </div>
      )}
      {draftStatus === 'sent' && (
        <div className="flex items-center gap-2 text-xs text-green-700 dark:text-green-300 border-t border-border pt-2">
          <Check className="h-3 w-3" /> Sent via {sentVia === 'google' ? 'Gmail' : 'Outlook'}.
        </div>
      )}
      {draftStatus === 'saved' && (
        <div className="flex items-center gap-2 text-xs text-green-700 dark:text-green-300 border-t border-border pt-2">
          <Check className="h-3 w-3" /> Draft saved.
        </div>
      )}
      {draftStatus === 'error' && (
        <div className="text-xs text-destructive border-t border-border pt-2">{draftError}</div>
      )}
      {draftStatus === 'scope_required' && (
        <div className="space-y-1 border-t border-border pt-2">
          <div className="text-xs text-amber-700 dark:text-amber-300">{draftError}</div>
          <a href={upgradeUrl} className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline">
            <ExternalLink className="h-3 w-3" /> Connect now
          </a>
        </div>
      )}
    </div>
  )
}

// ── Email send card — confirmation before sending via Gmail/Outlook ──────────

type EmailSendStatus = 'idle' | 'sending' | 'sent' | 'error' | 'scope_required'

function EmailSendCard({ intent }: { intent: SendEmailIntent }) {
  const [toField, setToField] = useState(intent.to.join(', '))
  const [subject, setSubject] = useState(intent.subject)
  const [body, setBody] = useState(intent.body)
  const [status, setStatus] = useState<EmailSendStatus>('idle')
  const [errorMsg, setErrorMsg] = useState('')
  const [upgradeUrl, setUpgradeUrl] = useState('')
  const [sentProvider, setSentProvider] = useState<string | null>(null)

  const handleSend = async (provider: 'google' | 'microsoft') => {
    const to = parseEmailList(toField)
    if (to.length === 0) {
      setStatus('error')
      setErrorMsg('Add at least one recipient before sending.')
      return
    }

    setStatus('sending')
    setErrorMsg('')

    try {
      const res = await fetch('/api/mail/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          provider,
          to,
          cc: intent.cc ?? [],
          bcc: intent.bcc ?? [],
          subject,
          body,
        }),
      })

      const data = await res.json()

      if (
        data.upgradeUrl &&
        (data.error === 'scope_required' || data.error === 'auth_reconnect_required')
      ) {
        setStatus('scope_required')
        setUpgradeUrl(data.upgradeUrl)
        setErrorMsg(data.message ?? `Connect ${provider === 'google' ? 'Gmail' : 'Outlook'} to send emails.`)
        return
      }

      if (!res.ok) {
        setStatus('error')
        setErrorMsg(data.error ?? data.message ?? 'Failed to send email.')
        return
      }

      setStatus('sent')
      setSentProvider(provider)
    } catch {
      setStatus('error')
      setErrorMsg('Network error. Please try again.')
    }
  }

  return (
    <div className="border border-border rounded-lg p-3 bg-muted/40 space-y-2">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Mail className="h-3 w-3" />
        Send Email
      </div>
      <div className="space-y-2 border-t border-border pt-2">
        <Input
          value={toField}
          onChange={(event) => {
            setToField(event.target.value)
            if (status === 'sent') setStatus('idle')
          }}
          placeholder="Recipient email"
          aria-label="Send email recipient"
          className="h-8 text-xs"
          disabled={status === 'sending'}
        />
        <Input
          value={subject}
          onChange={(event) => {
            setSubject(event.target.value)
            if (status === 'sent') setStatus('idle')
          }}
          placeholder="Subject"
          aria-label="Send email subject"
          className="h-8 text-xs font-medium"
          disabled={status === 'sending'}
        />
        <Textarea
          value={body}
          onChange={(event) => {
            setBody(event.target.value)
            if (status === 'sent') setStatus('idle')
          }}
          placeholder="Write your email..."
          aria-label="Send email body"
          rows={8}
          className="min-h-40 resize-y text-sm"
          disabled={status === 'sending'}
        />
      </div>

      {status === 'idle' && (
        <div className="flex gap-2 pt-1">
          <Button
            size="sm"
            onClick={() => handleSend('google')}
            className="h-7 gap-1 text-xs bg-blue-600 hover:bg-blue-700 text-white border-0"
          >
            <Mail className="h-3 w-3" /> Send via Gmail
          </Button>
          <Button
            size="sm"
            onClick={() => handleSend('microsoft')}
            className="h-7 gap-1 text-xs bg-blue-600 hover:bg-blue-700 text-white border-0"
          >
            <Mail className="h-3 w-3" /> Send via Outlook
          </Button>
        </div>
      )}

      {status === 'sending' && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground pt-1">
          <Loader2 className="h-3 w-3 animate-spin" /> Sending...
        </div>
      )}

      {status === 'sent' && (
        <div className="flex items-center gap-2 text-xs text-green-700 dark:text-green-300 pt-1">
          <Check className="h-3 w-3" /> Sent via {sentProvider === 'google' ? 'Gmail' : 'Outlook'}
        </div>
      )}

      {status === 'error' && (
        <div className="space-y-1 pt-1">
          <div className="text-xs text-destructive">{errorMsg}</div>
          <Button size="sm" variant="outline" onClick={() => setStatus('idle')} className="h-7 text-xs">
            Try again
          </Button>
        </div>
      )}

      {status === 'scope_required' && (
        <div className="space-y-1 pt-1">
          <div className="text-xs text-amber-700 dark:text-amber-300">{errorMsg}</div>
          <a
            href={upgradeUrl}
            className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline"
          >
            <ExternalLink className="h-3 w-3" /> Connect now
          </a>
        </div>
      )}
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

export function AIChat({
  onEventConfirmed,
  panelState = 'expanded',
  onTogglePanel,
  onSetPanelState,
}: AIChatProps) {
  // M1/M3 state
  const [messages, setMessages] = useState<Message[]>([])
  const [pendingProposal, setPendingProposal] = useState<PendingProposal | null>(null)
  const [inputValue, setInputValue] = useState('')
  const [chatAttachments, setChatAttachments] = useState<File[]>([])
  const attachmentContextRef = useRef(new AssistantAttachmentContext())
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const [introGreeting, setIntroGreeting] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [historyLoaded, setHistoryLoaded] = useState(false)
  // Session id resolved synchronously so every message in a conversation —
  // including the first user/assistant exchange — shares one session_id.
  // (useState alone races: appends from a pre-update closure each minted
  // their own random UUID, splitting one conversation across sessions.)
  const sessionIdRef = useRef<string | null>(null)
  const ensureSessionId = (): string => {
    if (sessionIdRef.current) return sessionIdRef.current
    let sessionId: string | null = null
    try {
      const saved = window.localStorage.getItem(CHAT_SESSION_KEY)?.trim()
      if (saved && SESSION_UUID_PATTERN.test(saved)) sessionId = saved
    } catch {
      // storage unavailable
    }
    if (!sessionId) sessionId = crypto.randomUUID()
    sessionIdRef.current = sessionId
    try {
      window.localStorage.setItem(CHAT_SESSION_KEY, sessionId)
    } catch {
      // ignore storage failures
    }
    return sessionId
  }
  const [voiceDialogOpen, setVoiceDialogOpen] = useState(false)
  const [voiceInteractionMode, setVoiceInteractionMode] = useState<VoiceInteractionMode>('transcribe')
  const [voicePlaybackEnabled, setVoicePlaybackEnabled] = useState(true)
  const [voicePlaybackEngine, setVoicePlaybackEngine] = useState<VoicePlaybackEngine>('browser')
  // Jarvis mode: auto-speak all assistant responses (even text-submitted), and
  // auto-resume listening after each reply. Deliberately NOT persisted across
  // sessions — carrying a silent "keep listening without me pressing
  // anything" flag across page loads is a real trust problem, not a
  // convenience. Every fresh mount starts back in ordinary transcribe mode;
  // the user re-enters hands-free mode explicitly each session if they want it.
  const [jarvisMode, setJarvisMode] = useState(false)
  const [voiceTranscript, setVoiceTranscript] = useState('')
  const [voiceInterimTranscript, setVoiceInterimTranscript] = useState('')
  const [voiceStatusMessage, setVoiceStatusMessage] = useState('Voice mode is ready.')
  const [voiceErrorMessage, setVoiceErrorMessage] = useState<string | null>(null)
  const [isVoiceListening, setIsVoiceListening] = useState(false)
  const [isVoiceSpeaking, setIsVoiceSpeaking] = useState(false)
  const [isVoiceTranscribing, setIsVoiceTranscribing] = useState(false)
  const [speechRecognitionSupported, setSpeechRecognitionSupported] = useState(false)
  const [mediaRecorderSupported, setMediaRecorderSupported] = useState(false)
  const [browserPlaybackSupported, setBrowserPlaybackSupported] = useState(false)
  const [meetingRecordingId, setMeetingRecordingId] = useState<string | null>(null)
  const [isMeetingRecording, setIsMeetingRecording] = useState(false)
  const [isMeetingUploadPending, setIsMeetingUploadPending] = useState(false)
  const [isMeetingRecorderBusy, setIsMeetingRecorderBusy] = useState(false)
  const [meetingElapsedSeconds, setMeetingElapsedSeconds] = useState(0)
  const [meetingRecorderError, setMeetingRecorderError] = useState<string | null>(null)
  const [usageLimit, setUsageLimit] = useState<UsageLimitPayload | null>(null)

  // Auto-scroll to bottom of message list
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const attachmentInputRef = useRef<HTMLInputElement>(null)
  const recognitionRef = useRef<SpeechRecognition | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const mediaChunksRef = useRef<Blob[]>([])
  const finalTranscriptRef = useRef('')
  const ignoreRecognitionResultRef = useRef(false)
  const cancelVoiceCaptureRef = useRef(false)
  // Guards against a second capture starting while getUserMedia() is still
  // awaiting the permission prompt, which would orphan the first stream/recorder.
  const voiceCaptureStartingRef = useRef(false)
  const mediaMimeTypeRef = useRef('')
  const isSpeakingRef = useRef(false)
  const vadRef = useRef<VADProcessor | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const vadIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = useRef<string | null>(null)
  const meetingRecorderRef = useRef<MediaRecorder | null>(null)
  const meetingStreamRef = useRef<MediaStream | null>(null)
  const meetingChunksRef = useRef<Blob[]>([])
  const meetingMimeTypeRef = useRef('audio/webm')
  const meetingStartedAtMsRef = useRef<number | null>(null)
  const meetingRecordingIdRef = useRef<string | null>(null)
  const submitAssistantMessageRef = useRef<((message: string, options?: AssistantSubmitOptions) => Promise<void>) | null>(null)
  const voicePlaybackEnabledRef = useRef(voicePlaybackEnabled)
  const voiceInteractionModeRef = useRef(voiceInteractionMode)
  const voicePlaybackEngineRef = useRef(voicePlaybackEngine)
  const jarvisModeRef = useRef(jarvisMode)
  const hasActivePlanningInteractionRef = useRef(false)
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    meetingRecordingIdRef.current = meetingRecordingId
  }, [meetingRecordingId])

  useEffect(() => {
    if (!isMeetingRecording) return
    const interval = setInterval(() => {
      const startedAt = meetingStartedAtMsRef.current
      if (!startedAt) return
      setMeetingElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
    }, 1000)
    return () => clearInterval(interval)
  }, [isMeetingRecording])

  const loadSessionMessages = async (sessionId: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/assistant/history?limit=200&session_id=${encodeURIComponent(sessionId)}`, { credentials: 'include' })
      if (!res.ok) return false
      const data = await res.json() as { messages: Array<{ role: string; content: string; metadata?: { workflow?: unknown }; session_id?: string }> }
      const loaded = (data.messages ?? [])
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .map(m => {
          const wf = m.role === 'assistant' && workflowReceipt(m.metadata?.workflow)
          return { role: m.role as 'user' | 'assistant', content: m.content,
            display: wf ? <>{m.content}<WorkflowProgressCard workflow={wf} readOnly /></> : undefined }
        })
      attachmentContextRef.current.clear()
      setMessages(loaded)
      window.localStorage.setItem(CHAT_LOCAL_CACHE_KEY, JSON.stringify(loaded.map(({role, content}) => ({role, content}))))
      window.localStorage.setItem(CHAT_SESSION_KEY, sessionId)
      sessionIdRef.current = sessionId
      return true
    } catch {
      return false
    }
  }

  // ── Persistent history: load on mount ────────────────────────────────────
  useEffect(() => {
    let mounted = true
    async function loadHistory() {
      const loadLocalFallback = () => {
        try {
          const raw = window.localStorage.getItem(CHAT_LOCAL_CACHE_KEY)
          if (!raw || !mounted) return
          const parsed = JSON.parse(raw) as Array<{ role: 'user' | 'assistant'; content: string; draftMeta?: DraftEmailIntent; reminderMeta?: ReminderPickerMeta }>
          const safe = (parsed ?? [])
            .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
            .map((m) => ({ role: m.role, content: m.content, ...(m.draftMeta ? { draftMeta: m.draftMeta } : {}), ...(m.reminderMeta ? { reminderMeta: m.reminderMeta } : {}) }))
          if (safe.length > 0) setMessages(safe)
        } catch {
          // ignore malformed local cache
        }
      }

      try {
        const savedSessionId = window.localStorage.getItem(CHAT_SESSION_KEY)?.trim()
        if (savedSessionId && !SESSION_UUID_PATTERN.test(savedSessionId)) {
          // Legacy non-UUID session id — the API rejects it; start fresh.
          window.localStorage.removeItem(CHAT_SESSION_KEY)
        } else if (savedSessionId) {
          const loaded = await loadSessionMessages(savedSessionId)
          if (loaded || !mounted) return
        }
        loadLocalFallback()
      } catch {
        loadLocalFallback()
      } finally {
        if (mounted) setHistoryLoaded(true)
      }
    }
    loadHistory()
    return () => { mounted = false }
  }, [])

  // ── Proactive study suggestions: load task-backed Canvas proposals ───────
  useEffect(() => {
    if (!historyLoaded) return
    let cancelled = false
    const SESSION_KEY = 'smartcalendar.proactive.canvasStudyProposals.lastCheck.v2'

    async function checkCanvasDeadlines() {
      const lastCheck = window.sessionStorage.getItem(SESSION_KEY)
      if (lastCheck) return

      try {
        const res = await fetch('/api/study/assignment-proposals?days_ahead=14&max_blocks=5', {
          credentials: 'include',
        })
        if (!res.ok || cancelled) return

        const data = await res.json() as {
          blocks?: ConfirmableStudyBlock[]
          assistant_message?: string
        }
        const blocks = (data.blocks ?? []).filter((block) =>
          typeof block.task_id === 'string'
          && typeof block.start_time_iso === 'string'
          && typeof block.end_time_iso === 'string'
        )
        if (blocks.length === 0 || cancelled || hasActivePlanningInteractionRef.current) return
        window.sessionStorage.setItem(SESSION_KEY, new Date().toISOString())

        const message = data.assistant_message
          ?? `I found ${blocks.length} study block${blocks.length === 1 ? '' : 's'} before your Canvas deadlines. Nothing has been added yet.`
        setPendingBlocks(blocks)
        setBlockConfirmIndex(0)
        setConfirmedCount(0)
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant' as const,
            content: message,
            display: <StudyPlanSummary blocks={blocks} />,
          },
        ])
      } catch {
        // silent — proactive feature should never block
      }
    }

    // Delay to avoid competing with initial page loads for browser connections
    const timer = setTimeout(checkCanvasDeadlines, 3000)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [historyLoaded])

  useEffect(() => {
    const onThreadSelected = (event: Event) => {
      const custom = event as CustomEvent<{ sessionId?: string }>
      const sessionId = custom.detail?.sessionId
      if (!sessionId) return
      void loadSessionMessages(sessionId)
    }
    window.addEventListener('assistantThreadSelected', onThreadSelected)
    return () => window.removeEventListener('assistantThreadSelected', onThreadSelected)
  }, [])

  // First-run intro. The greeting is kept out of `messages` on purpose: messages
  // are cached locally and sent as history, and the greeting should exist only
  // while the intro is on screen.
  useEffect(() => {
    const onGreeting = (event: Event) => {
      const message = (event as CustomEvent<{ message?: string | null }>).detail?.message
      setIntroGreeting(typeof message === 'string' && message.trim() ? message : null)
    }
    const onPrefill = (event: Event) => {
      const message = (event as CustomEvent<{ message?: string }>).detail?.message
      if (typeof message === 'string') setInputValue(message)
    }
    window.addEventListener(WALKTHROUGH_GREETING_EVENT, onGreeting)
    window.addEventListener(ASSISTANT_PREFILL_EVENT, onPrefill)
    return () => {
      window.removeEventListener(WALKTHROUGH_GREETING_EVENT, onGreeting)
      window.removeEventListener(ASSISTANT_PREFILL_EVENT, onPrefill)
    }
  }, [])

  useEffect(() => {
    voicePlaybackEnabledRef.current = voicePlaybackEnabled
  }, [voicePlaybackEnabled])

  useEffect(() => {
    jarvisModeRef.current = jarvisMode
  }, [jarvisMode])

  useEffect(() => {
    voiceInteractionModeRef.current = voiceInteractionMode
  }, [voiceInteractionMode])

  useEffect(() => {
    voicePlaybackEngineRef.current = voicePlaybackEngine
  }, [voicePlaybackEngine])

  useEffect(() => {
    setSpeechRecognitionSupported(!!getSpeechRecognitionConstructor())
    setMediaRecorderSupported(hasMediaRecorderSupport())
    setBrowserPlaybackSupported(hasSpeechSynthesisSupport())
  }, [])

  // ── Persistent history: save a message (best-effort, non-blocking) ────────
  const saveMessage = (
    role: 'user' | 'assistant',
    content: string,
    sessionId: string,
    metadata?: Record<string, unknown>,
  ) => {
    fetch('/api/assistant/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role, content, session_id: sessionId, ...(metadata ? { metadata } : {}) }),
      credentials: 'include',
    }).catch(() => { /* silent */ })
  }

  // M4 state
  const [preferences] = useState<StudyPreferences>(DEFAULT_PREFERENCES)
  const [pendingBlocks, setPendingBlocks] = useState<ConfirmableStudyBlock[] | null>(null)
  const [blockConfirmIndex, setBlockConfirmIndex] = useState(0)
  const [confirmedCount, setConfirmedCount] = useState(0)

  // Direct-write conflict state
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null)

  // Workflow state
  const [pendingWorkflow, setPendingWorkflow] = useState<PendingWorkflow | null>(null)
  // A message to send once the composer is free again ("Pick another time"
  // has to clear the proposal card first; the card keeps the chat busy).
  const [queuedAssistantMessage, setQueuedAssistantMessage] = useState<string | null>(null)
  const [pendingAutomationPrompt, setPendingAutomationPrompt] = useState<string | null>(null)
  const [automationClarificationQuestion, setAutomationClarificationQuestion] = useState<string | null>(null)
  const [automationClarificationOptions, setAutomationClarificationOptions] = useState<ClarificationOption[]>([])
  const [pendingAutomationDraft, setPendingAutomationDraft] = useState<PendingAutomationDraft | null>(null)
  const [isAutomationSubmitting, setIsAutomationSubmitting] = useState(false)
  const automationRunPollerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const lastAutomationRunStatusRef = useRef<string | null>(null)
  const workflowPollerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const lastWorkflowStatusRef = useRef<string | null>(null)

  useEffect(() => {
    hasActivePlanningInteractionRef.current = Boolean(
      pendingProposal
      || pendingBlocks
      || pendingConflict
      || pendingWorkflow
      || pendingAutomationPrompt
      || pendingAutomationDraft,
    )
  }, [
    pendingProposal,
    pendingBlocks,
    pendingConflict,
    pendingWorkflow,
    pendingAutomationPrompt,
    pendingAutomationDraft,
  ])

  useEffect(() => {
    return () => {
      if (automationRunPollerRef.current) {
        clearInterval(automationRunPollerRef.current)
        automationRunPollerRef.current = null
      }
      if (workflowPollerRef.current) {
        clearInterval(workflowPollerRef.current)
        workflowPollerRef.current = null
      }
    }
  }, [])

  // ── Helpers ─────────────────────────────────────────────────────────────────

  // `persistMeta` is stored on the message row but not rendered — it is the
  // audit trail for facts the assistant did not know on its own (what was
  // searched, when, and where the answer came from).
  const append = (role: 'user' | 'assistant', content: string, display?: ReactNode, sessionIdOverride?: string, draftMeta?: DraftEmailIntent, reminderMeta?: ReminderPickerMeta, persistMeta?: Record<string, unknown>) => {
    const resolvedSessionId = sessionIdOverride ?? ensureSessionId()

    setMessages(prev => {
      const next = [...prev, { role, content, display, draftMeta, reminderMeta }]
      const serializable = next.map((m) => ({ role: m.role, content: m.content, ...(m.draftMeta ? { draftMeta: m.draftMeta } : {}), ...(m.reminderMeta ? { reminderMeta: m.reminderMeta } : {}) }))
      try {
        window.localStorage.setItem(CHAT_LOCAL_CACHE_KEY, JSON.stringify(serializable))
      } catch {
        // local storage unavailable
      }
      return next
    })
    saveMessage(role, content, resolvedSessionId, persistMeta)
  }

  const appendWorkflow = (message: string, workflow: PendingWorkflow) => {
    const snapshot = workflowReceipt(workflow)
    append('assistant', message, <>{message}<WorkflowProgressCard workflow={workflow} readOnly reveal /></>,
      undefined, undefined, undefined, snapshot ? { workflow: snapshot } : undefined)
  }

  const stopVoicePlayback = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }

    const activeAudio = audioRef.current
    if (activeAudio) {
      activeAudio.pause()
      activeAudio.src = ''
      audioRef.current = null
    }

    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = null
    }

    setIsVoiceSpeaking(false)
  }

  const stopVoiceListening = () => {
    const recognition = recognitionRef.current
    if (!recognition) return
    try {
      recognition.stop()
    } catch {
      // ignore repeated stop calls
    }
  }

  const releaseVoiceStream = () => {
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
    mediaStreamRef.current = null
  }

  // PROTECTED SURFACE — do not change this without doing X.
  // Invariant: this must run on every capture-end path — manual stop, VAD
  // auto-stop, and recorder errors alike — or the 100ms interval keeps
  // sampling a dead stream and leaks the AudioContext.
  // Governing requirement(s): VOI-001..005 (docs/spec/voice-assistant.md).
  // Regression tests: src/components/chat/voiceCapturePolicy.test.ts, lib/voice/*.test.ts
  // If behavior must change: follow docs/spec/MASTER_SPEC.md section 11.
  //
  // Tear down the Jarvis voice-activity analysis (interval, detector, audio
  // context). Must run on every capture-end path — manual stop, VAD auto-stop,
  // and recorder errors — or the 100ms interval keeps sampling a dead stream.
  const cleanupVoiceAnalysis = () => {
    if (vadIntervalRef.current) {
      clearInterval(vadIntervalRef.current)
      vadIntervalRef.current = null
    }
    vadRef.current?.destroy()
    vadRef.current = null
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {})
      audioContextRef.current = null
    }
    analyserRef.current = null
  }

  const stopVoiceRecorder = () => {
    cleanupVoiceAnalysis()

    const recorder = mediaRecorderRef.current
    if (!recorder) return
    if (recorder.state === 'inactive') return

    try {
      recorder.stop()
    } catch {
      // ignore repeated stop calls
    }
  }

  const transcribeRecordedAudio = async (audioBlob: Blob, browserTranscript: string) => {
    const formData = new FormData()
    const mimeType = audioBlob.type || mediaMimeTypeRef.current || 'audio/webm'
    const extension = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm'
    formData.set('audio', new File([audioBlob], `voice-capture.${extension}`, { type: mimeType }))
    if (browserTranscript) {
      formData.set('browser_transcript', browserTranscript)
    }

    const res = await fetch(VOICE_STT_ROUTE, {
      method: 'POST',
      body: formData,
      credentials: 'include',
    })

    const data = await res.json().catch(() => ({})) as {
      transcript?: string
      normalized?: string
      degraded?: boolean
      error?: string
    }

    if (!res.ok) {
      throw new Error(data.error ?? 'Voice transcription failed.')
    }

    const transcript = normalizeVoiceTranscript(data.normalized || data.transcript || browserTranscript).normalized.trim()
    if (!transcript) {
      throw new Error('Voice transcription returned no text.')
    }

    return {
      transcript,
      degraded: Boolean(data.degraded),
    }
  }

  const finalizeMeetingRecordingFromRefs = async () => {
    const meetingId = meetingRecordingIdRef.current
    if (!meetingId) return

    const recorder = meetingRecorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        const existingOnStop = recorder.onstop
        recorder.onstop = (event) => {
          if (existingOnStop) {
            try { existingOnStop.call(recorder, event) } catch { /* ignore */ }
          }
          resolve()
        }
        try {
          recorder.stop()
        } catch {
          resolve()
        }
      })
    }

    meetingStreamRef.current?.getTracks().forEach((track) => track.stop())
    meetingStreamRef.current = null
    meetingRecorderRef.current = null

    const chunks = meetingChunksRef.current
    const mimeType = meetingMimeTypeRef.current || 'audio/webm'
    let audioUploaded = false

    if (chunks.length > 0) {
      const audioBlob = new Blob(chunks, { type: mimeType })
      if (audioBlob.size > 0) {
        const ext = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm'
        const formData = new FormData()
        formData.set('audio', new File([audioBlob], `meeting-recording.${ext}`, { type: mimeType }))
        formData.set('segment_index', '0')
        formData.set('completed', 'true')
        formData.set('started_at_ms', '0')
        formData.set('ended_at_ms', String(Math.max(0, Math.round(Date.now() - (meetingStartedAtMsRef.current ?? Date.now())))))
        const uploadResponse = await fetch(`/api/meetings/${meetingId}/audio`, {
          method: 'POST',
          credentials: 'include',
          body: formData,
        }).catch(() => null)
        audioUploaded = Boolean(uploadResponse?.ok)
        if (audioUploaded) meetingChunksRef.current = []
      }
    }

    const stopResponse = await fetch(`/api/meetings/${meetingId}/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        finalize: audioUploaded,
        generate_summary: audioUploaded,
        generate_recommendations: audioUploaded,
        client_will_process: true,
      }),
    }).catch(() => null)

    if (audioUploaded && stopResponse?.ok) {
      void fetch(`/api/meetings/${meetingId}/process`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ generate_summary: true, generate_recommendations: true, extract_action_items: true }),
      }).catch(() => {})
    }

    meetingRecordingIdRef.current = null
    meetingStartedAtMsRef.current = null
  }

  useEffect(() => {
    return () => {
      stopVoicePlayback()
      stopVoiceRecorder()
      releaseVoiceStream()
      void finalizeMeetingRecordingFromRefs()
      try {
        recognitionRef.current?.abort()
      } catch {
        // ignore teardown errors
      }
    }
  }, [])

  const speakWithBrowserVoice = async (text: string) => {
    if (!hasSpeechSynthesisSupport()) {
      setVoiceErrorMessage('This browser cannot play spoken replies.')
      setVoiceStatusMessage('Reply added to chat.')
      return
    }

    const utterance = new window.SpeechSynthesisUtterance(text)
    utterance.rate = 1
    utterance.pitch = 1
    utterance.onend = () => {
      isSpeakingRef.current = false
      setIsVoiceSpeaking(false)
      setVoiceStatusMessage('Reply added to chat.')
      if (jarvisModeRef.current) {
        setTimeout(() => {
          if (jarvisModeRef.current && !isVoiceListening) {
            handleVoiceToggleListening()
          }
        }, 500)
      }
    }
    utterance.onerror = () => {
      isSpeakingRef.current = false
      setIsVoiceSpeaking(false)
      setVoiceErrorMessage('Browser voice playback failed.')
      setVoiceStatusMessage('Reply added to chat.')
    }

    window.speechSynthesis.cancel()
    isSpeakingRef.current = true
    setIsVoiceSpeaking(true)
    setVoiceStatusMessage('Assistant is speaking.')
    window.speechSynthesis.speak(utterance)
  }

  const speakAssistantReply = async (text: string) => {
    const cleaned = text.trim()
    if (!cleaned) return

    stopVoicePlayback()

    if (voicePlaybackEngineRef.current === 'elevenlabs') {
      try {
        setIsVoiceSpeaking(true)
        setVoiceStatusMessage('Assistant is generating voice...')

        const res = await fetch(VOICE_TTS_ROUTE, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ text: cleaned }),
        })

        if (!res.ok) {
          const data = await res.json().catch(() => ({}))
          // Any TTS-service failure (quota exhausted, not configured, etc.)
          // falls back to the browser voice silently — and sticks with it for
          // the rest of the session so we don't retry the failing call on
          // every reply. Voice must "just work" without an ElevenLabs key.
          if (browserPlaybackSupported) {
            setVoicePlaybackEngine('browser')
            voicePlaybackEngineRef.current = 'browser'
            setIsVoiceSpeaking(false)
            await speakWithBrowserVoice(cleaned)
            return
          }
          throw new Error(data.error ?? 'Voice playback failed.')
        }

        const audioBlob = await res.blob()
        const audioUrl = URL.createObjectURL(audioBlob)
        audioUrlRef.current = audioUrl

        const audio = new Audio(audioUrl)
        audioRef.current = audio
        audio.onended = () => {
          isSpeakingRef.current = false
          setIsVoiceSpeaking(false)
          setVoiceStatusMessage('Reply added to chat.')
          if (audioUrlRef.current) {
            URL.revokeObjectURL(audioUrlRef.current)
            audioUrlRef.current = null
          }
          audioRef.current = null
          if (jarvisModeRef.current) {
            setTimeout(() => {
              if (jarvisModeRef.current && !isVoiceListening) {
                handleVoiceToggleListening()
              }
            }, 500)
          }
        }
        audio.onerror = () => {
          isSpeakingRef.current = false
          setIsVoiceSpeaking(false)
          setVoiceErrorMessage('ElevenLabs audio playback failed.')
          setVoiceStatusMessage('Reply added to chat.')
        }

        isSpeakingRef.current = true
        await audio.play()
        setVoiceStatusMessage('Assistant is speaking.')
        return
      } catch (error) {
        setIsVoiceSpeaking(false)

        // Network/playback error → fall back to the browser voice silently and
        // stick with it; only surface an error if there's no browser voice.
        if (browserPlaybackSupported) {
          setVoicePlaybackEngine('browser')
          voicePlaybackEngineRef.current = 'browser'
          await speakWithBrowserVoice(cleaned)
        } else {
          setVoiceErrorMessage(error instanceof Error ? error.message : 'Voice playback unavailable.')
          setVoiceStatusMessage('Reply added to chat.')
        }
        return
      }
    }

    await speakWithBrowserVoice(cleaned)
  }

  const maybeSpeakReply = async (text: string | null | undefined, options?: AssistantSubmitOptions) => {
    const cleaned = text?.trim()
    if (!cleaned) return

    // Jarvis mode: always speak, even for text-submitted messages
    if (jarvisModeRef.current) {
      await speakAssistantReply(cleaned)
      return
    }

    if (!options?.autoSpeakReply || !voicePlaybackEnabledRef.current) {
      setVoiceStatusMessage('Reply added to chat.')
      return
    }

    await speakAssistantReply(cleaned)
  }

  const isBusy = isLoading || isAutomationSubmitting || isVoiceTranscribing || !!pendingProposal || !!pendingBlocks || !!pendingConflict || !!pendingWorkflow

  const looksLikeInboxCleanupRequest = (text: string) => {
    const normalized = text.toLowerCase()
    const hasInbox = normalized.includes('inbox')
    const hasCleanupIntent =
      normalized.includes('clean') ||
      normalized.includes('spam') ||
      normalized.includes('promo') ||
      normalized.includes('promotion') ||
      normalized.includes('junk') ||
      normalized.includes('newsletter')
    return hasInbox && hasCleanupIntent
  }

  const clearAutomationDraftState = () => {
    setPendingAutomationPrompt(null)
    setAutomationClarificationQuestion(null)
    setAutomationClarificationOptions([])
    setPendingAutomationDraft(null)
  }

  const monitorAutomationRun = (runId: string) => {
    if (automationRunPollerRef.current) {
      clearInterval(automationRunPollerRef.current)
      automationRunPollerRef.current = null
    }
    lastAutomationRunStatusRef.current = null

    const stop = () => {
      if (automationRunPollerRef.current) {
        clearInterval(automationRunPollerRef.current)
        automationRunPollerRef.current = null
      }
    }

    const poll = async () => {
      const res = await fetch(`/api/automations/runs/${runId}`, { credentials: 'include' })
      if (!res.ok) return

      const data = await res.json().catch(() => ({})) as {
        run?: { status?: string; error?: string | null }
        summary?: { affected?: number; archived?: number; marked_read?: number; trashed?: number; completed_steps?: number; total_steps?: number }
      }

      const status = data.run?.status ?? 'running'
      if (status === lastAutomationRunStatusRef.current) return
      lastAutomationRunStatusRef.current = status

      if (status === 'awaiting_confirmation') {
        append('assistant', 'Execution is waiting for your confirmation on a protected step.')
        stop()
        return
      }

      if (status === 'failed') {
        append('assistant', data.run?.error ?? 'Automation run failed.')
        stop()
        return
      }

      if (status === 'completed') {
        const summary = data.summary ?? {}
        const affected = Number(summary.affected ?? 0)
        const archived = Number(summary.archived ?? 0)
        const markedRead = Number(summary.marked_read ?? 0)
        const trashed = Number(summary.trashed ?? 0)
        const message = affected > 0
          ? `Done. Processed ${affected} emails (archived ${archived}, marked read ${markedRead}, trashed ${trashed}).`
          : 'Done. No matching emails needed cleanup.'
        append('assistant', message)
        stop()
        return
      }

      const completedSteps = Number(data.summary?.completed_steps ?? 0)
      const totalSteps = Number(data.summary?.total_steps ?? 0)
      if (totalSteps > 0) {
        append('assistant', `Agent is working on it (${completedSteps}/${totalSteps} steps complete).`)
      } else {
        append('assistant', 'Agent is working on it.')
      }
    }

    void poll()
    automationRunPollerRef.current = setInterval(() => {
      void poll()
    }, 2500)
  }

  const monitorWorkflow = (workflowId: string) => {
    if (workflowPollerRef.current) {
      clearInterval(workflowPollerRef.current)
      workflowPollerRef.current = null
    }
    lastWorkflowStatusRef.current = null

    const stop = () => {
      if (workflowPollerRef.current) {
        clearInterval(workflowPollerRef.current)
        workflowPollerRef.current = null
      }
    }

    const poll = async () => {
      const res = await fetch(`/api/assistant/workflow/${workflowId}`, { credentials: 'include' })
      if (!res.ok) return

      const data = await res.json().catch(() => ({})) as {
        workflow?: { status?: string }
        steps?: WorkflowStepInfo[]
        awaitingStep?: WorkflowStepInfo | null
      }

      const updated: PendingWorkflow = {
        workflowId,
        status: data.workflow?.status ?? 'running',
        steps: data.steps ?? [],
        awaitingStep: data.awaitingStep ?? null,
      }

      setPendingWorkflow(updated)

      if (updated.status === lastWorkflowStatusRef.current) return
      lastWorkflowStatusRef.current = updated.status

      if (updated.status === 'awaiting_confirmation' || updated.status === 'awaiting_conflict_resolution') {
        stop()
        return
      }

      if (updated.status === 'completed' || updated.status === 'failed' || updated.status === 'cancelled') {
        stop()
        setPendingWorkflow(null)
        const msg = updated.status === 'completed'
          ? buildWorkflowCompletionMessage(updated)
          : updated.status === 'failed'
            ? `Workflow failed at step: ${updated.steps.find((s) => s.status === 'failed')?.error ?? 'unknown error'}`
            : 'Workflow cancelled.'
        appendWorkflow(msg, updated)
        if (updated.status === 'completed') onEventConfirmed?.()
      }
    }

    void poll()
    workflowPollerRef.current = setInterval(() => {
      void poll()
    }, 2500)
  }

  useEffect(() => {
    if (!pendingWorkflow) {
      if (workflowPollerRef.current) {
        clearInterval(workflowPollerRef.current)
        workflowPollerRef.current = null
      }
      return
    }

    if (pendingWorkflow.isBatchProposal || pendingWorkflow.status === 'completed' || pendingWorkflow.status === 'failed' || pendingWorkflow.status === 'cancelled') {
      return
    }

    monitorWorkflow(pendingWorkflow.workflowId)
  }, [pendingWorkflow?.workflowId])

  const handleNewChat = () => {
    attachmentContextRef.current.clear()
    setMessages([])
    setInputValue('')
    setPendingProposal(null)
    setPendingBlocks(null)
    setBlockConfirmIndex(0)
    setConfirmedCount(0)
    setPendingConflict(null)
    setPendingWorkflow(null)
    setUsageLimit(null)
    clearAutomationDraftState()
    sessionIdRef.current = null
    try {
      window.localStorage.removeItem(CHAT_LOCAL_CACHE_KEY)
      window.localStorage.removeItem(CHAT_SESSION_KEY)
    } catch {
      // ignore storage failures
    }
  }

  // AST-032: a chat deleted from the sidebar must not stay on screen.
  useEffect(() => {
    const onThreadDeleted = (event: Event) => {
      const deleted = (event as CustomEvent<{ sessionId?: string | null }>).detail?.sessionId ?? null
      if (deleted === null || deleted === sessionIdRef.current) handleNewChat()
    }
    window.addEventListener('assistantThreadDeleted', onThreadDeleted)
    return () => window.removeEventListener('assistantThreadDeleted', onThreadDeleted)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const draftAutomationTask = async (
    prompt: string,
    inboxProvider?: InboxProvider,
    cleanupMode: CleanupMode = 'safe',
  ) => {
    setIsAutomationSubmitting(true)
    try {
      const res = await fetch('/api/automations/nlp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          prompt,
          create: false,
          cleanup_mode: cleanupMode,
          ...(inboxProvider ? { inbox_provider: inboxProvider } : {}),
        }),
      })

      const data = await res.json()
      if (!res.ok) {
        append('assistant', data.error ?? 'Failed to draft automation task.')
        return
      }

      if (data.requires_clarification) {
        setPendingAutomationPrompt(prompt)
        setPendingAutomationDraft(null)
        setAutomationClarificationQuestion(data.clarification?.question ?? 'Which inbox should I clean?')
        setAutomationClarificationOptions((data.clarification?.options ?? []) as ClarificationOption[])
        append('assistant', data.clarification?.question ?? 'Which inbox should I clean?')
        return
      }

      const steps = (data.draft?.steps ?? []) as Array<{ contract: string; risk: string; payload: Record<string, unknown> }>
      const selected = (
        steps.find((s) => s.contract === 'gmail.clean' || s.contract === 'inbox.clean')?.payload?.provider ?? inboxProvider
      ) as InboxProvider | undefined
      if (!selected) {
        append('assistant', 'I still need to know which inbox to clean.')
        return
      }

      setPendingAutomationPrompt(null)
      setAutomationClarificationQuestion(null)
      setAutomationClarificationOptions([])
      setPendingAutomationDraft({
        prompt,
        inboxProvider: selected,
        cleanupMode,
        name: data.draft?.name ?? 'Inbox cleanup',
        steps,
      })
      append('assistant', `Prepared ${cleanupMode === 'deep' ? 'deep' : 'safe'} inbox cleanup tasks for ${selected === 'google' ? 'Gmail' : 'Outlook'}. Press Execute when ready.`)
    } catch {
      append('assistant', 'Network error while preparing automation.')
    } finally {
      setIsAutomationSubmitting(false)
    }
  }

  const executePendingAutomation = async () => {
    if (!pendingAutomationDraft) return
    setIsAutomationSubmitting(true)
    try {
      const createRes = await fetch('/api/automations/nlp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          prompt: pendingAutomationDraft.prompt,
          inbox_provider: pendingAutomationDraft.inboxProvider,
          cleanup_mode: pendingAutomationDraft.cleanupMode,
          create: true,
        }),
      })
      const createData = await createRes.json()
      if (!createRes.ok) {
        append('assistant', createData.error ?? 'Could not create automation.')
        return
      }
      if (createData.status === 'needs_input') {
        const message = createData.clarification?.question
          ?? (Array.isArray(createData.missing) && createData.missing.length > 0
            ? `I need more details: ${createData.missing.join(', ')}.`
            : 'I need a bit more information before creating this automation.')
        setPendingAutomationPrompt(pendingAutomationDraft.prompt)
        setAutomationClarificationQuestion(createData.clarification?.question ?? null)
        setAutomationClarificationOptions((createData.clarification?.options ?? []) as ClarificationOption[])
        append('assistant', message)
        return
      }

      const automationId = createData.automation?.id as string | undefined
      if (!automationId) {
        append('assistant', 'Automation created without ID. Please retry.')
        return
      }

      const activateRes = await fetch(`/api/automations/${automationId}/activate`, {
        method: 'POST',
        credentials: 'include',
      })
      if (!activateRes.ok) {
        const activateData = await activateRes.json().catch(() => ({}))
        append('assistant', activateData.error ?? 'Failed to activate automation.')
        return
      }

      const runRes = await fetch(`/api/automations/${automationId}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          trigger_source: 'chat_task_execute',
          input_payload: {
            origin: 'ai_chat',
            prompt: pendingAutomationDraft.prompt,
          },
        }),
      })
      const runData = await runRes.json().catch(() => ({}))
      if (!runRes.ok) {
        append('assistant', runData.error ?? 'Failed to execute automation.')
        return
      }

      if (runData.awaiting_confirmation) {
        append('assistant', 'Task execution started and is waiting for confirmation on protected steps.')
      } else {
        append('assistant', 'Task execution started. I am processing your inbox tasks now.')
      }
      const runId = runData.run?.id as string | undefined
      if (runId) {
        monitorAutomationRun(runId)
      }
      clearAutomationDraftState()
      window.dispatchEvent(new Event('refreshCalendarEvents'))
    } catch {
      append('assistant', 'Network error while executing automation.')
    } finally {
      setIsAutomationSubmitting(false)
    }
  }

  // ── Single-event handlers (M1, unchanged) ────────────────────────────────────

  const handleConfirm = async () => {
    if (!pendingProposal) return
    setIsLoading(true)

    try {
      const res = await fetch('/api/assistant/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intent: pendingProposal.intent,
          ...(pendingProposal.availabilityOverride ? { availability_override: true } : {}),
          command_id: pendingProposal.commandId,
        }),
      })

      const data = await res.json()

      if (res.status === 409) {
        if (data.stage === 'availability_unverified') {
          append('assistant', data.error ?? 'Live availability could not be verified on every selected calendar. The event is still proposed; confirm again if you want to proceed anyway.')
          setPendingProposal((current) => current ? { ...current, availabilityOverride: true } : current)
          return
        }
        const names = (data.conflicts ?? []).map((c: { title: string }) => c.title).join(', ')
        append('assistant', `Conflict with: ${names || 'an existing event'}. Please choose a different time.`)
        setPendingProposal(null)
        return
      }

      if (!res.ok) {
        append('assistant', data.error ?? 'Failed to confirm. Please try again.')
        return
      }

      append('assistant', data.message ?? 'The calendar change was committed. Review its receipt for destination status.')
      setPendingProposal(null)
      onEventConfirmed?.()
    } catch {
      append('assistant', 'Network error while confirming. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const handleCancel = () => {
    append('assistant', 'Cancelled. What would you like to schedule instead?')
    setPendingProposal(null)
  }

  // ── Conflict force-schedule handlers ─────────────────────────────────────────

  const handleForceSchedule = async () => {
    if (!pendingConflict) return
    setIsLoading(true)

    try {
      const res = await fetch('/api/assistant/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent: pendingConflict.intent, force: true, command_id: pendingConflict.commandId }),
      })

      const data = await res.json()

      if (res.ok || data.event) {
        append('assistant', data.message ?? 'The event was committed with a conflict override. Review its receipt for destination status.')
        setPendingConflict(null)
        onEventConfirmed?.()
      } else {
        append('assistant', data.error ?? 'Failed to schedule. Please try again.')
        setPendingConflict(null)
      }
    } catch {
      append('assistant', 'Network error. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const handleConflictCancel = () => {
    append('assistant', 'Cancelled. What else can I help you schedule?')
    setPendingConflict(null)
  }

  const handleUseSuggestedTime = async () => {
    if (!pendingConflict?.suggestedTime) return
    setIsLoading(true)

    try {
      // Build a new intent with the suggested time
      const suggested = pendingConflict.suggestedTime
      const local = new Intl.DateTimeFormat('sv-SE', {
        timeZone: suggested.timezone ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      })
      const [sDate, sStart] = local.format(new Date(suggested.start)).split(' ')
      const [endDate, sEnd] = local.format(new Date(suggested.end)).split(' ')
      const updatedIntent = {
        ...pendingConflict.intent,
        event: {
          ...pendingConflict.intent.event,
          date: sDate,
          end_date: endDate,
          start_time: sStart,
          end_time: sEnd,
        },
      }

      const res = await fetch('/api/assistant/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent: updatedIntent, command_id: pendingConflict.commandId }),
      })

      const data = await res.json()

      if (res.ok || data.event) {
        append('assistant', data.message ?? `The event was committed at ${suggested.display}.`)
        setPendingConflict(null)
        onEventConfirmed?.()
      } else if (res.status === 409) {
        append('assistant', data.error ?? 'The suggested time also has a conflict. Please choose a different time.')
        setPendingConflict(null)
      } else {
        append('assistant', data.error ?? 'Failed to schedule. Please try again.')
        setPendingConflict(null)
      }
    } catch {
      append('assistant', 'Network error. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  // ── Multi-block handlers (M4) ─────────────────────────────────────────────

  const handleBlockConfirm = async () => {
    if (!pendingBlocks) return
    const block = pendingBlocks[blockConfirmIndex]
    setIsLoading(true)
    const confirmation = buildStudyBlockConfirmationRequest(block)

    let succeeded = false
    let failureMessage = 'That study block could not be added. Please try again.'
    try {
      const res = await fetch(confirmation.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(confirmation.payload),
      })

      const data = await res.json()

      if (res.ok || data.event) {
        succeeded = true
        onEventConfirmed?.()
      } else if (typeof data.error === 'string' && data.error.trim()) {
        failureMessage = data.error
      }
      // Manual M4 blocks retain their existing skip-on-failure behavior.
      // Task-backed Canvas proposals remain pending for an explicit retry below.
    } catch {
      failureMessage = 'Network error while adding that study block. Please try again.'
    } finally {
      setIsLoading(false)
    }

    if (!succeeded && block.task_id) {
      append('assistant', `${failureMessage} Nothing was added, and this proposal is still ready to confirm.`)
      return
    }

    advanceBlockSeries(succeeded)
  }

  const handleBlockSkip = () => {
    advanceBlockSeries(false)
  }

  const handleCancelAll = () => {
    append('assistant', 'Study plan cancelled. What else can I help you schedule?')
    setPendingBlocks(null)
    setBlockConfirmIndex(0)
    setConfirmedCount(0)
  }

  function advanceBlockSeries(wasConfirmed: boolean) {
    const nextConfirmedCount = confirmedCount + (wasConfirmed ? 1 : 0)
    const nextIndex = blockConfirmIndex + 1

    if (!pendingBlocks) return

    if (nextIndex >= pendingBlocks.length) {
      // All blocks processed — show summary and clear
      const total = pendingBlocks.length
      append(
        'assistant',
        `${nextConfirmedCount} of ${total} study block${total !== 1 ? 's' : ''} added to your calendar.`,
      )
      setPendingBlocks(null)
      setBlockConfirmIndex(0)
      setConfirmedCount(0)
    } else {
      setConfirmedCount(nextConfirmedCount)
      setBlockConfirmIndex(nextIndex)
    }
  }

  // ── Workflow handlers ──────────────────────────────────────────────────────

  const handleWorkflowAction = async (
    action: 'confirm' | 'confirm_all' | 'skip' | 'cancel' | 'resolve_conflict',
    stepId?: string,
    resolution?: 'use_suggested' | 'force' | 'skip',
    scheduleAnyway = false,
    decisions?: Decision[],
  ) => {
    if (!pendingWorkflow) return
    setIsLoading(true)
    try {
      const res = await fetch(`/api/assistant/workflow/${pendingWorkflow.workflowId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'confirm_all'
          ? { ...confirmAllRequestBody(scheduleAnyway), decisions }
          : { action, step_id: stepId, ...(resolution ? { resolution } : {}) }),
      })
      const data = await res.json()

      if (!res.ok) {
        // Do not strand the card. Returning here used to leave pendingWorkflow
        // set at a non-terminal status with nothing polling it, so the spinner
        // ran forever and the composer stayed blocked — even when the step had
        // actually succeeded and only a duplicate confirm was rejected.
        // Re-read the server's view and reconcile against that instead.
        const settled = await fetch(`/api/assistant/workflow/${pendingWorkflow.workflowId}`, { credentials: 'include' })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null) as { workflow?: { status?: string }; steps?: WorkflowStepInfo[] } | null

        const settledStatus = settled?.workflow?.status
        if (settledStatus === 'completed' || settledStatus === 'failed' || settledStatus === 'cancelled') {
          setPendingWorkflow(null)
          appendWorkflow(settledStatus === 'completed'
            ? buildWorkflowCompletionMessage({ steps: settled?.steps ?? [] })
            : settledStatus === 'failed'
              ? `Workflow failed at step: ${(settled?.steps ?? []).find((s) => s.status === 'failed')?.error ?? 'unknown error'}`
              : 'Workflow cancelled.', { workflowId: pendingWorkflow.workflowId, steps: settled?.steps ?? [], status: settledStatus, awaitingStep: null })
          if (settledStatus === 'completed') onEventConfirmed?.()
          return
        }

        append('assistant', data.error ?? 'The proposed schedule could not be confirmed. I left it unchanged so you can try again.')
        // Resume polling so a workflow that settles a moment later still clears.
        monitorWorkflow(pendingWorkflow.workflowId)
        return
      }

      if (action === 'cancel') {
        setPendingWorkflow(null)
        append('assistant', 'Workflow cancelled.')
        return
      }

      const updated: PendingWorkflow = {
        workflowId: data.workflowId ?? pendingWorkflow.workflowId,
        status: data.status ?? pendingWorkflow.status,
        steps: data.steps ?? [],
        awaitingStep: data.awaitingStep ?? null,
        isBatchProposal: false,
      }

      if (updated.status === 'completed' || updated.status === 'failed' || updated.status === 'cancelled') {
        setPendingWorkflow(null)
        const msg = updated.status === 'completed'
          ? buildWorkflowCompletionMessage(updated)
          : updated.status === 'failed'
            ? `Workflow failed at step: ${updated.steps.find((s: WorkflowStepInfo) => s.status === 'failed')?.error ?? 'unknown error'}`
            : 'Workflow cancelled.'
        appendWorkflow(msg, updated)
        if (updated.status === 'completed') onEventConfirmed?.()
      } else {
        setPendingWorkflow(updated)
        monitorWorkflow(updated.workflowId)
      }
    } catch {
      append('assistant', 'Error advancing workflow. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const submitAssistantMessage = async (rawMessage: string, options: AssistantSubmitOptions = {}) => {
    const message = rawMessage.trim()
    if (!message || isBusy) return
    const attachments = options.attachments ?? []
    const attachmentNames = attachments.map((file) => file.name)
    const visibleMessage = attachmentNames.length > 0
      ? `${message}\n\nAttached: ${attachmentNames.join(', ')}`
      : message
    const scheduleCommandId = pendingConfirmationCommandId()

    const resolvedSessionId = ensureSessionId()

    append('user', visibleMessage, undefined, resolvedSessionId)
    setIsLoading(true)
    dispatchWalkthroughEvent(ASSISTANT_MESSAGE_SENT_EVENT)

    try {
      if (isScheduleRequest(message, attachmentNames)) {
        attachmentContextRef.current.clear()
        try {
          const proposal = await proposeSchedule(attachments)
          const summary = proposal.status === 'imported'
            ? proposal.imported + ' events already on your calendar.'
            : 'Review your term dates and weekly classes before importing.'
          append('assistant', summary, <ScheduleReview proposal={proposal} />, resolvedSessionId)
        } catch (error) {
          append('assistant', error instanceof Error ? error.message : 'Could not read this schedule.', undefined, resolvedSessionId)
        }
        return
      }
      if (attachments.length === 0 && looksLikeInboxCleanupRequest(message)) {
        setIsLoading(false)
        await draftAutomationTask(message)
        if (voiceDialogOpen) {
          setVoiceStatusMessage('Task draft ready in chat.')
        }
        return
      }

      let attachmentContext = attachmentContextRef.current.get(resolvedSessionId)
      if (attachments.length > 0) {
        // Replacing a file must not leave the previous file active if reading fails.
        attachmentContextRef.current.clear()
        const form = new FormData()
        for (const file of attachments) form.append('files', file)
        const attachmentResponse = await fetch('/api/assistant/attachments', {
          method: 'POST',
          body: form,
        })
        const attachmentData = await attachmentResponse.json().catch(() => ({}))
        if (!attachmentResponse.ok || typeof attachmentData.attachment_context !== 'string') {
          const errorMessage = attachmentData.error ?? 'I could not read that attachment. Please try another file.'
          append('assistant', errorMessage)
          await maybeSpeakReply(errorMessage, options)
          return
        }
        attachmentContext = attachmentData.attachment_context
        attachmentContextRef.current.set(resolvedSessionId, attachmentData.attachment_context)
      }

      const res = await fetch('/api/assistant/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          ...(attachmentContext ? { attachment_context: attachmentContext } : {}),
          // AST-031: the server reads this conversation's earlier turns from
          // assistant_messages. The web saves every message it shows itself
          // (see append), so the server does not save the turn again.
          conversation_id: resolvedSessionId,
          client_saves_turn: true,
          command_id: scheduleCommandId,
          client_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || undefined,
          ...(jarvisModeRef.current ? { jarvis_mode: true } : {}),
        }),
      })

      const data = await res.json()

      const reachedLimit = parseUsageLimitPayload(data)
      if (!res.ok && reachedLimit) {
        setUsageLimit(reachedLimit)
        return
      }

      if (!res.ok && data.stage !== 'conflict') {
        const errorMessage = data.error ?? 'Something went wrong. Try again.'
        append('assistant', errorMessage)
        await maybeSpeakReply(errorMessage, options)
        return
      }

      setUsageLimit(null)

      // The assistant answered a question instead of changing the calendar.
      // Nothing was written, so there is no proposal to confirm and no state to
      // set — just the reply and its sources.
      if (data.stage === 'answer') {
        const msg = data.assistant_message || 'I looked that up but came back empty handed.'
        append('assistant', msg, undefined, undefined, undefined, undefined, {
          ...(data.sources?.length ? { sources: data.sources } : {}),
          ...(data.web_lookup ? { web_lookup: data.web_lookup } : {}),
        })
        await maybeSpeakReply(msg, options)
        return
      }

      // AST-019: a proposal that clashes with the calendar is still a planned
      // batch; show it as a card the owner can add anyway with one tap.
      const conflictCard = readConflictProposalCard(data)
      if (conflictCard) {
        const msg = data.assistant_message || 'This schedule overlaps your calendar.'
        append('assistant', msg)
        setPendingWorkflow({
          workflowId: conflictCard.workflowId,
          status: data.status ?? 'planning',
          steps: data.steps ?? [],
          awaitingStep: null,
          isBatchProposal: true,
          scheduleAnyway: true,
          clashes: data.clashes,
        })
        await maybeSpeakReply(msg, options)
        return
      }

      if (data.stage === 'clarification') {
        const msg = data.assistant_message || "What would you like to schedule?"
        append('assistant', msg)
        await maybeSpeakReply(msg, options)
        return
      }

      if (data.stage === 'confirmed') {
        // The reminder is offered as a control just below, so the line without
        // the reminder question is shown here (AST-018).
        const msg = data.confirmation_message || data.assistant_message || data.message || 'Added to your calendar.'
        const normalized = data.normalized ?? {}
        append(
          'assistant',
          msg,
          <ConfirmedEventBadge
            title={normalized.title ?? 'Event'}
            startTime={normalized.start_time ?? normalized.start_time_iso ?? ''}
            message={msg}
            conferencing={data.conferencing}
          />
        )
        onEventConfirmed?.()
        await maybeSpeakReply(msg, options)

        // Offer the reminder as a control rather than a question. Asking in text
        // costs two turns — "yes" cannot be acted on, because the system prompt
        // forbids inventing an offset, so the model has to ask "when?" next.
        // Only when the event does not already have one. Both reminder shapes
        // count: the model answers "remind me at 5pm" with reminder_local_times,
        // not reminder_minutes, and offering the picker on top of that let the
        // user overwrite a correct reminder with a relative offset.
        const confirmedEventId = typeof data.eventId === 'string' ? data.eventId : null
        const alreadyHasReminder =
          (Array.isArray(normalized.reminder_minutes) && normalized.reminder_minutes.length > 0) ||
          (Array.isArray(normalized.reminder_local_times) &&
            normalized.reminder_local_times.length > 0)
        if (confirmedEventId && !alreadyHasReminder) {
          setTimeout(() => {
            append(
              'assistant',
              'Want a reminder for that?',
              undefined,
              undefined,
              undefined,
              {
                eventId: confirmedEventId,
                title: normalized.title ?? 'that event',
                startTime: normalized.start_time ?? normalized.start_time_iso ?? undefined,
                allDay: normalized.all_day === true,
              },
            )
          }, 400)
          return
        }

        if (data.enrichment_hint) {
          setTimeout(() => {
            append('assistant', data.enrichment_hint as string)
          }, 400)
        }
        return
      }

      if (data.stage === 'conflict' && data.intent) {
        const msg = data.assistant_message || data.message || 'That time slot conflicts with an existing event.'
        append('assistant', msg, <ConflictBadge message={msg} />)
        setPendingConflict({
          intent: data.intent as CreateScheduleIntent,
          commandId: scheduleCommandId,
          message: msg,
          suggestedTime: data.suggested_time as SuggestedTime | undefined,
        })
        await maybeSpeakReply(msg, options)
        return
      }

      if (data.stage === 'availability_unverified' && data.intent) {
        const msg = data.assistant_message || 'Live availability could not be verified on every selected calendar. Confirm only if you want to schedule without that verification.'
        append('assistant', msg)
        setPendingProposal({
          intent: data.intent as ScheduleIntent,
          commandId: scheduleCommandId,
          normalized: data.normalized,
          availabilityOverride: true,
        })
        await maybeSpeakReply(msg, options)
        return
      }

      if (data.stage === 'workflow') {
        const wf: PendingWorkflow = {
          workflowId: data.workflow_id,
          status: data.status,
          steps: data.steps ?? [],
          awaitingStep: data.awaiting_step ?? null,
        }
        const msg = data.assistant_message || 'Working on your request...'
        if (wf.status === 'completed') {
          appendWorkflow(msg, wf)
          onEventConfirmed?.()
          await maybeSpeakReply(msg, options)
        } else if (wf.status === 'failed') {
          const failureMessage = `Workflow failed: ${wf.steps.find((s: WorkflowStepInfo) => s.status === 'failed')?.error ?? 'unknown error'}`
          appendWorkflow(msg, wf)
          append('assistant', failureMessage)
          await maybeSpeakReply(msg, options)
        } else {
          append('assistant', msg, <WorkflowProgressCard workflow={wf} readOnly />)
          setPendingWorkflow(wf)
          monitorWorkflow(wf.workflowId)
          await maybeSpeakReply(msg, options)
        }
        return
      }

      if (data.stage === 'batch_proposal') {
        const wf: PendingWorkflow = {
          workflowId: data.workflow_id,
          status: data.status ?? 'planning',
          steps: data.steps ?? [],
          awaitingStep: null,
          isBatchProposal: true,
        }
        const msg = data.assistant_message || 'I found open time for each item. Confirm once to add the complete schedule.'
        append('assistant', msg)
        setPendingWorkflow(wf)
        await maybeSpeakReply(msg, options)
        return
      }

      if (data.stage === 'negotiation_started') {
        const msg = data.assistant_message || 'Meeting proposal sent. Waiting for response.'
        append('assistant', msg, <NegotiationStatusCard message={msg} negotiationId={data.negotiationId} />)
        await maybeSpeakReply(msg, options)
        return
      }

      if (data.stage === 'negotiation_status') {
        const msg = data.assistant_message || 'Here is the current meeting proposal status.'
        append('assistant', msg, <NegotiationStatusCard message={msg} negotiationId={data.negotiationId} />)
        await maybeSpeakReply(msg, options)
        return
      }

      if (data.stage === 'negotiation_accepted') {
        const msg = data.assistant_message || 'Meeting accepted and added to both calendars.'
        append('assistant', msg, (
          <div className="flex items-center gap-2 rounded-lg border border-green-100 bg-green-50 p-3 text-sm text-green-900 dark:border-green-900/50 dark:bg-green-950 dark:text-green-200">
            <Check className="h-4 w-4 flex-shrink-0" />
            <span>{msg}</span>
          </div>
        ))
        onEventConfirmed?.()
        await maybeSpeakReply(msg, options)
        return
      }

      if (data.stage === 'negotiation_fallback') {
        const msg = data.assistant_message || `That person isn't on ScholarCal. You can email them with suggested times instead.`
        append('assistant', msg, (
          <div className="space-y-2 rounded-lg border border-amber-100 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 flex-shrink-0" />
              <span>{msg}</span>
            </div>
            {data.fallbackEmail && (
              <div className="text-xs text-muted-foreground">
                Try: &ldquo;Send an email to {data.fallbackEmail} suggesting meeting times&rdquo;
              </div>
            )}
          </div>
        ))
        await maybeSpeakReply(msg, options)
        return
      }

      if (data.stage === 'proposed_multi') {
        const blocks: ProposedBlock[] = data.blocks ?? []

        if (blocks.length === 0) {
          const msg = data.assistant_message || "I couldn't find enough free time before the deadline. Try adjusting your quiet hours or deadline."
          append('assistant', msg)
          await maybeSpeakReply(msg, options)
          return
        }

        const msg = data.assistant_message || `Study plan — ${blocks.length} block${blocks.length !== 1 ? 's' : ''} proposed.`
        setPendingBlocks(blocks)
        setBlockConfirmIndex(0)
        setConfirmedCount(0)
        append('assistant', msg, <StudyPlanSummary blocks={blocks} />)
        await maybeSpeakReply(msg, options)
        return
      }

      if (data.stage === 'email_send_confirm' && data.sendIntent) {
        const sendIntent = data.sendIntent as SendEmailIntent
        const preview = `Send email to ${sendIntent.to.join(', ')}: "${sendIntent.subject}"`
        append('assistant', preview, <EmailSendCard intent={sendIntent} />)
        await maybeSpeakReply(data.assistant_message || preview, options)
        return
      }

      if (data.stage === 'email_draft' && data.draft) {
        const draft = data.draft as DraftEmailIntent
        const parts: string[] = [
          ...(draft.to ? [`To: ${draft.to}`] : []),
          `Subject: ${draft.subject}`,
          '',
          draft.body,
        ]
        append('assistant', parts.join('\n'), <EmailDraftCard draft={draft} />, undefined, draft)
        await maybeSpeakReply(data.assistant_message || `I drafted an email with subject ${draft.subject}.`, options)
        return
      }

      if (data.stage === 'proposed' && data.intent) {
        const proposedIntent = data.intent as ScheduleIntent
        const fallbackText = proposedIntent.action === 'create'
          ? `I'll schedule "${proposedIntent.event.title}" on ${proposedIntent.event.date} from ${proposedIntent.event.start_time} to ${proposedIntent.event.end_time}.${proposedIntent.event.location ? ` Location: ${proposedIntent.event.location}.` : ''} Confirm?`
          : proposedIntent.action === 'update'
            ? `Confirm the requested update to "${proposedIntent.event.title ?? 'this event'}"?`
            : `Confirm cancellation of "${proposedIntent.event.title ?? 'this event'}"?`
        const displayText = data.assistant_message || fallbackText
        append('assistant', displayText)
        setPendingProposal({ intent: proposedIntent, commandId: scheduleCommandId, normalized: data.normalized })
        await maybeSpeakReply(displayText, options)
        return
      }

      const fallbackReply = data.assistant_message || "I couldn't extract a scheduling intent. Could you be more specific? e.g. \"Schedule a meeting tomorrow at 3pm for 1 hour\""
      append('assistant', fallbackReply)
      await maybeSpeakReply(fallbackReply, options)
    } catch {
      const networkMessage = 'Network error. Please try again.'
      append('assistant', networkMessage)
      await maybeSpeakReply(networkMessage, options)
    } finally {
      setIsLoading(false)
    }
  }

  submitAssistantMessageRef.current = submitAssistantMessage

  // AST-019 "Pick another time": drop the clashing proposal and ask for a
  // time that does not overlap, as the owner's next message.
  const handlePickAnotherTime = () => {
    if (!pendingWorkflow) return
    const workflowId = pendingWorkflow.workflowId
    setPendingWorkflow(null)
    void fetch(`/api/assistant/workflow/${workflowId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'cancel' }),
    }).catch(() => {})
    setQueuedAssistantMessage(PICK_ANOTHER_TIME_MESSAGE)
  }

  useEffect(() => {
    if (!queuedAssistantMessage || isBusy) return
    const next = queuedAssistantMessage
    setQueuedAssistantMessage(null)
    void submitAssistantMessageRef.current?.(next)
  }, [queuedAssistantMessage, isBusy])

  useEffect(() => {
    if (!speechRecognitionSupported) return

    const RecognitionCtor = getSpeechRecognitionConstructor()
    if (!RecognitionCtor) return

    const recognition = new RecognitionCtor()
    recognition.continuous = false
    recognition.interimResults = true
    recognition.lang = 'en-US'

    recognition.onstart = () => {
      setIsVoiceListening(true)
      if (!mediaRecorderRef.current || mediaRecorderRef.current.state !== 'recording') {
        setVoiceStatusMessage('Listening...')
      }
    }

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      let finalTranscript = ''
      let interimTranscript = ''

      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index]
        const transcript = result[0]?.transcript?.trim() ?? ''
        if (!transcript) continue

        if (result.isFinal) {
          finalTranscript += `${transcript} `
        } else {
          interimTranscript += `${transcript} `
        }
      }

      const compactFinal = `${finalTranscriptRef.current} ${finalTranscript}`.replace(/\s+/g, ' ').trim()
      const normalizedFinal = normalizeVoiceTranscript(compactFinal).normalized
      finalTranscriptRef.current = normalizedFinal
      setVoiceTranscript(normalizedFinal)
      setVoiceInterimTranscript(normalizeVoiceTranscript(interimTranscript).normalized)
    }

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      setVoiceInterimTranscript('')

      // In recorder-backed voice flows, speech recognition is only a live preview.
      // Keep recording even if preview fails (especially transient network errors).
      if (isRecorderBackedCaptureActive(mediaRecorderRef.current?.state)) {
        if (event.error !== 'network') {
          setVoiceErrorMessage(getSpeechRecognitionErrorMessage(event.error))
        }
        setVoiceStatusMessage('Live preview paused. Continue speaking...')
        return
      }

      setIsVoiceListening(false)
      setVoiceErrorMessage(getSpeechRecognitionErrorMessage(event.error))
      setVoiceStatusMessage('Voice capture stopped.')
    }

    recognition.onend = () => {
      setVoiceInterimTranscript('')

      if (ignoreRecognitionResultRef.current) {
        ignoreRecognitionResultRef.current = false
        finalTranscriptRef.current = ''
        setVoiceTranscript('')
        setIsVoiceListening(false)
        setVoiceStatusMessage('Voice capture canceled.')
        return
      }

      if (isRecorderBackedCaptureActive(mediaRecorderRef.current?.state)) {
        // Browser speech recognition is only a best-effort live preview when
        // MediaRecorder is available. Chrome/Safari can end that preview after
        // a transient provider/network failure; the server-backed recording is
        // still healthy and must remain authoritative until the user (or VAD)
        // explicitly stops it.
        setVoiceStatusMessage('Live preview paused. Continue speaking...')
        return
      }

      const transcript = normalizeVoiceTranscript(finalTranscriptRef.current).normalized.trim()
      if (!transcript) {
        setIsVoiceListening(false)
        setVoiceStatusMessage('Voice capture stopped.')
        return
      }

      setIsVoiceListening(false)
      setVoiceTranscript(transcript)

      if (voiceInteractionModeRef.current === 'conversation') {
        setVoiceStatusMessage('Sending your request...')
        void submitAssistantMessageRef.current?.(transcript, { autoSpeakReply: voicePlaybackEnabledRef.current })
      } else {
        setInputValue(transcript)
        setVoiceStatusMessage('Parsed transcript added to the text box. Send it when ready.')
      }
    }

    recognitionRef.current = recognition

    return () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null
      }
      try {
        recognition.abort()
      } catch {
        // ignore teardown errors
      }
    }
  }, [speechRecognitionSupported])

  const handleVoiceToggleListening = () => {
    if (isVoiceListening) {
      cancelVoiceCaptureRef.current = false
      setVoiceStatusMessage('Processing audio...')
      stopVoiceListening()
      stopVoiceRecorder()
      return
    }

    // Echo cancellation: don't start recording while TTS is playing
    if (isSpeakingRef.current) {
      return
    }

    if (isBusy || isVoiceSpeaking) {
      setVoiceStatusMessage('Resolve the pending assistant action before starting another voice request.')
      return
    }

    // Prefer the recorder + ScholarCal server transcription in every voice
    // mode. Browser recognition has a provider-controlled network dependency
    // and is retained only as a fallback on browsers without MediaRecorder.
    const captureTransport = selectVoiceCaptureTransport(mediaRecorderSupported, speechRecognitionSupported)
    if (captureTransport === 'unsupported') {
      setVoiceErrorMessage('Voice note needs browser speech recognition or server transcription.')
      return
    }
    if (shouldStartBrowserSpeechRecognition(captureTransport)) {
      if (!recognitionRef.current) return

      stopVoicePlayback()
      cancelVoiceCaptureRef.current = false
      ignoreRecognitionResultRef.current = false
      finalTranscriptRef.current = ''
      setVoiceTranscript('')
      setVoiceInterimTranscript('')
      setVoiceErrorMessage(null)

      try {
        recognitionRef.current.start()
      } catch {
        setVoiceErrorMessage('Voice capture is already starting. Try again in a moment.')
      }
      return
    }

    stopVoicePlayback()
    cancelVoiceCaptureRef.current = false
    ignoreRecognitionResultRef.current = false
    finalTranscriptRef.current = ''
    mediaChunksRef.current = []
    setVoiceTranscript('')
    setVoiceInterimTranscript('')
    setVoiceErrorMessage(null)

    // Ignore repeat presses while the mic permission prompt is still pending —
    // a second getUserMedia() would orphan the first stream and recorder.
    if (voiceCaptureStartingRef.current) return
    voiceCaptureStartingRef.current = true

    void (async () => {
      try {
        // Fail fast if we're not in a secure context (HTTPS or localhost)
        if (typeof window !== 'undefined' && !window.isSecureContext) {
          setVoiceErrorMessage('Voice requires a secure connection (HTTPS). Please use localhost or deploy with SSL.')
          setVoiceStatusMessage('Voice capture stopped.')
          return
        }

        let stream = mediaStreamRef.current
        if (!stream) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          mediaStreamRef.current = stream
        }

        // PROTECTED SURFACE — voice capture lifecycle, see cleanupVoiceAnalysis above.
        const mimeType = getPreferredAudioMimeType()
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream)
        // Trust the recorder's actual container (Safari/iOS may fall back to
        // audio/mp4); mislabeling the upload makes the STT provider reject it.
        const recorderMimeType = resolveRecordedMimeType(recorder.mimeType, mimeType)
        mediaMimeTypeRef.current = recorderMimeType

        mediaRecorderRef.current = recorder
        mediaChunksRef.current = []

        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) {
            mediaChunksRef.current.push(event.data)
          }
        }

        // A hardware/OS failure mid-capture (mic unplugged, device revoked, or
        // the audio track ending) would otherwise leave the UI stuck on
        // "Listening..." forever. Surface it, reset state, and release the mic.
        recorder.onerror = () => {
          cleanupVoiceAnalysis()
          mediaChunksRef.current = []
          mediaRecorderRef.current = null
          cancelVoiceCaptureRef.current = false
          setIsVoiceListening(false)
          setIsVoiceTranscribing(false)
          setVoiceInterimTranscript('')
          setVoiceErrorMessage('The microphone stopped unexpectedly. Check your mic connection and try again.')
          setVoiceStatusMessage('Voice capture stopped.')
          releaseVoiceStream()
        }

        // If the mic track ends on its own (unplugged, another app seized it,
        // or the OS revoked permission), stop the recorder so onstop/onerror
        // can run its normal finalize-or-reset path instead of hanging.
        stream.getAudioTracks().forEach((track) => {
          track.onended = () => {
            if (mediaRecorderRef.current?.state === 'recording') {
              try { mediaRecorderRef.current.stop() } catch { /* already stopping */ }
            }
          }
        })

        recorder.onstop = () => {
          // VAD can auto-stop the recorder without going through
          // stopVoiceRecorder(), so tear the analysis down here too.
          cleanupVoiceAnalysis()
          const chunks = [...mediaChunksRef.current]
          mediaChunksRef.current = []
          mediaRecorderRef.current = null
          setIsVoiceListening(false)

          if (cancelVoiceCaptureRef.current) {
            cancelVoiceCaptureRef.current = false
            finalTranscriptRef.current = ''
            setVoiceTranscript('')
            setVoiceInterimTranscript('')
            setIsVoiceTranscribing(false)
            setVoiceStatusMessage('Voice capture canceled.')
            releaseVoiceStream()
            return
          }

          const audioBlob = chunks.length > 0 ? new Blob(chunks, { type: recorderMimeType }) : null
          if (!audioBlob || audioBlob.size < 4000) {
            setIsVoiceTranscribing(false)
            setVoiceStatusMessage(audioBlob ? 'Recording too short — try speaking longer.' : 'Voice capture stopped.')
            releaseVoiceStream()
            return
          }

          const browserTranscript = normalizeVoiceTranscript(finalTranscriptRef.current).normalized.trim()
          setIsVoiceTranscribing(true)
          setVoiceStatusMessage('Transcribing your request...')

          void transcribeRecordedAudio(audioBlob, browserTranscript)
            .then(async ({ transcript, degraded }) => {
              finalTranscriptRef.current = transcript
              setVoiceTranscript(transcript)
              setVoiceInterimTranscript('')

              if (degraded) {
                setVoiceErrorMessage('Using browser transcript because server transcription was unavailable.')
              }

              if (voiceInteractionModeRef.current === 'conversation') {
                setVoiceStatusMessage('Sending your request...')
                await submitAssistantMessageRef.current?.(transcript, { autoSpeakReply: voicePlaybackEnabledRef.current })
              } else {
                setInputValue(transcript)
                setVoiceStatusMessage('Transcript added to the text box. Send it when ready.')
              }
            })
            .catch((error: unknown) => {
              setVoiceErrorMessage(error instanceof Error ? error.message : 'Voice transcription failed.')
              setVoiceStatusMessage('Voice capture stopped.')
            })
            .finally(() => {
              setIsVoiceTranscribing(false)
              releaseVoiceStream()
            })
        }

        recorder.start(250)
        voiceCaptureStartingRef.current = false
        setIsVoiceListening(true)
        setVoiceStatusMessage('Listening...')

        // VAD setup for Jarvis mode
        if (jarvisModeRef.current && mediaStreamRef.current) {
          try {
            const audioCtx = new AudioContext()
            audioContextRef.current = audioCtx
            const source = audioCtx.createMediaStreamSource(mediaStreamRef.current)
            const analyser = audioCtx.createAnalyser()
            analyser.fftSize = 2048
            source.connect(analyser)
            analyserRef.current = analyser

            const vadRecordingStartTime = Date.now()
            vadRef.current = createVADProcessor({
              silenceThreshold: 0.015,
              silenceDuration: 2000,
              onSpeechEnd: () => {
                // Require at least 1.5s of recording to avoid empty transcripts
                if (Date.now() - vadRecordingStartTime < 1500) return
                // Auto-stop recording when user stops speaking
                if (mediaRecorderRef.current?.state === 'recording') {
                  mediaRecorderRef.current.stop()
                }
                if (recognitionRef.current) {
                  try { recognitionRef.current.stop() } catch {}
                }
              },
            })

            const dataArray = new Float32Array(analyser.fftSize)
            vadIntervalRef.current = setInterval(() => {
              if (analyserRef.current) {
                analyserRef.current.getFloatTimeDomainData(dataArray)
                vadRef.current?.processAudioFrame(dataArray)
              }
            }, 100)
          } catch {
            // VAD is optional — continue without it
          }
        }

        // Do not run browser-vendor SpeechRecognition beside MediaRecorder.
        // Electron and some Chromium installs report a provider `network`
        // failure even though the microphone and server upload are healthy.
        // Recorder-backed capture intentionally shows no interim transcript.
      } catch (error) {
        cleanupVoiceAnalysis()
        releaseVoiceStream()
        mediaRecorderRef.current = null
        setIsVoiceListening(false)

        let errorMsg = 'Microphone access failed.'
        if (error instanceof DOMException) {
          switch (error.name) {
            case 'NotAllowedError':
              errorMsg = 'Microphone permission denied. Please allow mic access in your browser settings and try again.'
              break
            case 'NotFoundError':
              errorMsg = 'No microphone found. Please connect an audio input device.'
              break
            case 'NotReadableError':
            case 'AbortError':
              errorMsg = 'Microphone is in use by another application. Close other apps using the mic and try again.'
              break
            case 'OverconstrainedError':
              errorMsg = 'Could not find a suitable microphone. Try using a different audio device.'
              break
            default:
              errorMsg = `Could not start audio capture: ${error.message}`
          }
        } else if (error instanceof Error) {
          errorMsg = error.message
        }

        setVoiceErrorMessage(errorMsg)
        setVoiceStatusMessage('Voice capture stopped.')
      } finally {
        // Always release the start guard so a failed attempt never wedges the
        // control in a permanently-disabled state.
        voiceCaptureStartingRef.current = false
      }
    })()
  }

  const beginMeetingCapture = async (meetingId: string) => {
    let stream: MediaStream | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })

      const mimeType = getPreferredAudioMimeType()
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream)
      const recorderMimeType = recorder.mimeType || mimeType || 'audio/webm'

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) meetingChunksRef.current.push(event.data)
      }
      recorder.onerror = () => {
        setMeetingRecorderError('The meeting recorder hit a browser error. Stop and try again.')
      }

      // Do not expose a live server session in UI state until browser capture
      // has actually started; MediaRecorder.start() can fail synchronously.
      recorder.start()
      meetingRecorderRef.current = recorder
      meetingStreamRef.current = stream
      meetingMimeTypeRef.current = recorderMimeType
      meetingRecordingIdRef.current = meetingId
      setMeetingRecordingId(meetingId)
      setIsMeetingRecording(true)
      setIsMeetingUploadPending(false)
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop())
      throw error
    }
  }

  const assertMeetingRecorderAvailable = () => {
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      throw new Error('Meeting recording requires HTTPS or localhost.')
    }
    if (!hasMediaRecorderSupport()) {
      throw new Error('This browser cannot record meeting audio.')
    }
  }

  const startMeetingRecording = async () => {
    if (isMeetingRecorderBusy || isMeetingRecording) return

    let createdMeetingId: string | null = null
    setIsMeetingRecorderBusy(true)
    setMeetingRecorderError(null)

    try {
      assertMeetingRecorderAvailable()
      meetingChunksRef.current = []
      const res = await fetch('/api/meetings/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          title: `Meeting ${new Date().toLocaleString()}`,
          participants: [],
          source: 'manual',
          capture: { audio: true, screen: false, system_audio: false },
          context: { workspace: 'personal', tags: [] },
          consent: { user_confirmed_recording: true, disclaimer_version: 'v1' },
        }),
      })

      const rawBody: unknown = await res.json().catch(() => ({}))
      const reachedLimit = parseUsageLimitPayload(rawBody)
      if (!res.ok && reachedLimit) {
        setUsageLimit(reachedLimit)
        return
      }
      const body = rawBody as { data?: { meeting_id?: string }; error?: string }
      if (!res.ok) throw new Error(body.error ?? 'Could not start meeting recording.')
      const meetingId = body.data?.meeting_id
      if (!meetingId) throw new Error('Meeting started but no meeting ID was returned.')
      createdMeetingId = meetingId

      setUsageLimit(null)
      meetingStartedAtMsRef.current = Date.now()
      setMeetingElapsedSeconds(0)
      await beginMeetingCapture(meetingId)
      createdMeetingId = null
      append('assistant', 'Meeting recording started. Press the recording button again to stop and generate notes.')
    } catch (error) {
      if (createdMeetingId) {
        await fetch(`/api/meetings/${createdMeetingId}/stop`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            finalize: false,
            generate_summary: false,
            generate_recommendations: false,
            client_will_process: true,
          }),
        }).catch(() => null)
        meetingStartedAtMsRef.current = null
      }
      const message = error instanceof Error ? error.message : 'Could not start meeting recording.'
      setMeetingRecorderError(message)
    } finally {
      setIsMeetingRecorderBusy(false)
    }
  }

  const pauseMeetingRecording = async () => {
    const meetingId = meetingRecordingIdRef.current
    if (!meetingId || isMeetingRecorderBusy) return

    setIsMeetingRecorderBusy(true)
    setMeetingRecorderError(null)

    try {
      const recorder = meetingRecorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        await new Promise<void>((resolve) => {
          const existingOnStop = recorder.onstop
          recorder.onstop = (event) => {
            if (existingOnStop) {
              try { existingOnStop.call(recorder, event) } catch { /* ignore */ }
            }
            resolve()
          }
          recorder.stop()
        })
      }

      meetingStreamRef.current?.getTracks().forEach((track) => track.stop())
      meetingStreamRef.current = null
      meetingRecorderRef.current = null

      setIsMeetingRecording(false)
      setIsMeetingUploadPending(true)
      append('assistant', 'Recording paused. Resume to keep recording, or send it to generate meeting notes.')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not pause meeting recording.'
      setMeetingRecorderError(message)
    } finally {
      setIsMeetingRecorderBusy(false)
    }
  }

  const resumeMeetingRecording = async () => {
    const meetingId = meetingRecordingIdRef.current
    if (!meetingId || isMeetingRecorderBusy || isMeetingRecording) return

    setIsMeetingRecorderBusy(true)
    setMeetingRecorderError(null)
    try {
      assertMeetingRecorderAvailable()
      await beginMeetingCapture(meetingId)
      append('assistant', 'Recording resumed.')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not resume meeting recording.'
      setMeetingRecorderError(message)
    } finally {
      setIsMeetingRecorderBusy(false)
    }
  }

  const sendMeetingRecording = async () => {
    const meetingId = meetingRecordingIdRef.current
    if (!meetingId || isMeetingRecorderBusy) return

    setIsMeetingRecorderBusy(true)
    setMeetingRecorderError(null)

    try {
      let uploadWasLimited = false
      const chunks = meetingChunksRef.current
      const mimeType = meetingMimeTypeRef.current || 'audio/webm'
      const audioBlob = chunks.length > 0 ? new Blob(chunks, { type: mimeType }) : null

      if (!audioBlob || audioBlob.size === 0) {
        const cancelResponse = await fetch(`/api/meetings/${meetingId}/stop`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            finalize: false,
            generate_summary: false,
            generate_recommendations: false,
            client_will_process: true,
          }),
        }).catch(() => null)
        if (cancelResponse?.ok) {
          setIsMeetingRecording(false)
          setIsMeetingUploadPending(false)
          setMeetingRecordingId(null)
          meetingRecordingIdRef.current = null
          meetingStartedAtMsRef.current = null
          setMeetingElapsedSeconds(0)
        }
        throw new Error('The browser produced no meeting audio. The empty session was canceled; check your microphone and try again.')
      }

      if (audioBlob.size > 0) {
        const ext = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm'
        const formData = new FormData()
        formData.set('audio', new File([audioBlob], `meeting-recording.${ext}`, { type: mimeType }))
        formData.set('segment_index', '0')
        formData.set('completed', 'true')
        formData.set('started_at_ms', '0')
        formData.set('ended_at_ms', String(Math.max(0, Math.round((Date.now() - (meetingStartedAtMsRef.current ?? Date.now()))))))

        const uploadRes = await fetch(`/api/meetings/${meetingId}/audio`, {
          method: 'POST',
          credentials: 'include',
          body: formData,
        })
        const rawUploadBody: unknown = await uploadRes.json().catch(() => ({}))
        const uploadLimit = parseUsageLimitPayload(rawUploadBody)
        const uploadBody = rawUploadBody as { error?: string }
        if (!uploadRes.ok) {
          if (uploadLimit) {
            uploadWasLimited = true
            setUsageLimit(uploadLimit)
            meetingChunksRef.current = []
          }
          else throw new Error(uploadBody.error ?? 'Could not upload meeting audio. Your recording is retained so you can retry.')
        }
      }

      const stopRes = await fetch(`/api/meetings/${meetingId}/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          finalize: !uploadWasLimited,
          generate_summary: !uploadWasLimited,
          generate_recommendations: !uploadWasLimited,
          client_will_process: true,
        }),
      })
      const stopBody = await stopRes.json().catch(() => ({})) as { error?: string; code?: string }
      if (!stopRes.ok) {
        if (stopBody.code === 'MEETING_TRANSCRIPT_EMPTY') {
          meetingChunksRef.current = []
          setIsMeetingRecording(false)
          setIsMeetingUploadPending(false)
          setMeetingRecordingId(null)
          meetingRecordingIdRef.current = null
          meetingStartedAtMsRef.current = null
          setMeetingElapsedSeconds(0)
        }
        throw new Error(stopBody.error ?? 'Could not stop meeting recording.')
      }
      // Keep the Blob until the server accepts finalization. Retrying the same
      // segment is idempotent, so a transient stop failure cannot turn the next
      // click into an empty-session cancellation.
      meetingChunksRef.current = []

      if (!uploadWasLimited) {
        void fetch(`/api/meetings/${meetingId}/process`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ generate_summary: true, generate_recommendations: true, extract_action_items: true }),
        }).catch(() => {})
      }

      append(
        'assistant',
        uploadWasLimited
          ? 'Meeting recording stopped. Transcription was not started because this week’s allowance is used up.'
          : 'Meeting recording stopped. ScholarCal is generating transcript notes and action items.',
      )
      setIsMeetingRecording(false)
      setIsMeetingUploadPending(false)
      setMeetingRecordingId(null)
      meetingRecordingIdRef.current = null
      meetingStartedAtMsRef.current = null
      setMeetingElapsedSeconds(0)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not stop meeting recording.'
      setMeetingRecorderError(message)
    } finally {
      setIsMeetingRecorderBusy(false)
    }
  }

  const deleteMeetingRecording = async () => {
    const meetingId = meetingRecordingIdRef.current
    meetingChunksRef.current = []
    meetingStreamRef.current?.getTracks().forEach((track) => track.stop())
    meetingStreamRef.current = null
    meetingRecorderRef.current = null
    setIsMeetingRecording(false)
    setIsMeetingUploadPending(false)
    setMeetingRecordingId(null)
    meetingRecordingIdRef.current = null
    meetingStartedAtMsRef.current = null
    setMeetingElapsedSeconds(0)

    if (meetingId) {
      void fetch(`/api/meetings/${meetingId}/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ finalize: false, generate_summary: false, generate_recommendations: false }),
      }).catch(() => {})
    }
  }

  const handleMeetingRecorderToggle = () => {
    const action = getMeetingRecorderAction(isMeetingRecording)
    if (action === 'stop_recording') {
      void pauseMeetingRecording()
      return
    }
    void startMeetingRecording()
  }

  const handleVoiceSendTranscript = async () => {
    const transcript = normalizeVoiceTranscript(voiceTranscript).normalized.trim()
    if (!transcript || isBusy) return
    setVoiceTranscript(transcript)
    setVoiceStatusMessage('Sending your request...')
    await submitAssistantMessage(transcript, { autoSpeakReply: false })
  }

  // Always-available escape hatch: the interaction-mode buttons in the voice
  // dialog are disabled while jarvisMode is on (mid hands-free conversation
  // shouldn't silently swap modes), which otherwise leaves no way back to
  // ordinary transcribe mode once jarvisMode is active.
  const handleExitJarvisMode = () => {
    ignoreRecognitionResultRef.current = true
    cancelVoiceCaptureRef.current = true
    stopVoiceListening()
    stopVoiceRecorder()
    setJarvisMode(false)
    jarvisModeRef.current = false
    setVoiceInteractionMode('transcribe')
    voiceInteractionModeRef.current = 'transcribe'
    setVoiceStatusMessage('Hands-free mode is off.')
  }

  const handleVoiceDialogOpenChange = (open: boolean) => {
    setVoiceDialogOpen(open)
    if (!open) {
      ignoreRecognitionResultRef.current = true
      cancelVoiceCaptureRef.current = true
      stopVoiceListening()
      stopVoiceRecorder()
      stopVoicePlayback()
      setVoiceInterimTranscript('')
      setIsVoiceTranscribing(false)
      setVoiceStatusMessage('Voice mode is ready.')
      return
    }

    setVoiceErrorMessage(null)
    setVoiceStatusMessage('Voice mode is ready.')
  }

  const startInlineVoiceRequest = (action: VoiceCaptureAction) => {
    const autoSubmit = shouldAutoSubmitVoiceCapture(action)
    const spokenReply = shouldUseSpokenReply(action)
    const mode: VoiceInteractionMode = autoSubmit ? 'conversation' : 'transcribe'
    setVoiceInteractionMode(mode)
    voiceInteractionModeRef.current = mode
    setJarvisMode(autoSubmit)
    jarvisModeRef.current = autoSubmit
    if (spokenReply) {
      // Enable spoken replies but keep the user's chosen engine (browser by
      // default, which needs no API key). ElevenLabs is used only if the user
      // selected it; speakAssistantReply falls back to browser silently if it
      // isn't configured, so voice mode always talks back.
      setVoicePlaybackEnabled(true)
      voicePlaybackEnabledRef.current = true
    }
    setVoiceDialogOpen(false)
    setVoiceErrorMessage(null)
    setVoiceStatusMessage(autoSubmit ? 'Voice mode is ready.' : 'Voice note is recording.')
    window.setTimeout(() => {
      if (!isVoiceListening) handleVoiceToggleListening()
    }, 0)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const attachments = [...chatAttachments]
    const message = inputValue.trim() || (isScheduleRequest('', attachments.map(file => file.name))
      ? 'Import my schedule'
      : attachments.length > 0
      ? 'Read these attachments and help me add any schedules, deadlines, or tasks they contain to my calendar.'
      : '')
    if (!message || isBusy) return

    setInputValue('')
    setChatAttachments([])
    setAttachmentError(null)
    await submitAssistantMessage(message, { attachments })
  }

  const handleAttachmentSelection = (files: FileList | null) => {
    const incoming = Array.from(files ?? [])
    if (incoming.length === 0) return
    setChatAttachments((current) => {
      const result = validateChatAttachments(current, incoming)
      setAttachmentError(result.error)
      return result.files
    })
  }

  // ── Render ────────────────────────────────────────────────────────────────

  const currentBlock = pendingBlocks ? pendingBlocks[blockConfirmIndex] : null
  const lastAssistantMessage = [...messages]
    .reverse()
    .find((message) => message.role === 'assistant')
    ?.content ?? null
  const voiceInputBlocked = isBusy || isVoiceSpeaking
  const primaryChatAction = getPrimaryChatAction(inputValue || (chatAttachments.length > 0 ? 'attachment' : ''))
  const isVoiceNoteRecording = isVoiceListening && voiceInteractionMode === 'transcribe'
  const isVoiceModeActive = isVoiceListening && voiceInteractionMode === 'conversation'
  const meetingRecorderAction = getMeetingRecorderAction(isMeetingRecording)
  const meetingMinutes = Math.floor(meetingElapsedSeconds / 60)
  const meetingSeconds = String(meetingElapsedSeconds % 60).padStart(2, '0')

  // Peek height = just the header bar (~44px)
  const isCollapsed = panelState === 'collapsed'
  const isPeek = panelState === 'peek'
  const isExpanded = panelState === 'expanded'

  return (
    <>
      <div
        className="flex flex-col bg-background border rounded-lg overflow-hidden transition-all duration-200 max-h-[34rem]"
        style={{ height: isCollapsed ? '44px' : isExpanded ? '100%' : '120px' }}
        data-testid="ai-chat-panel"
        data-panel-state={panelState}
      >
      {/* ── Header (always visible) ─────────────────────────────────────────── */}
      <div className="p-3 border-b border-border flex items-center gap-2 shrink-0">
        <RobotFace className="h-5 w-6" />
        <h3 className="font-semibold text-sm flex-1">AI Scheduling Assistant</h3>
        <button
          type="button"
          onClick={handleNewChat}
          aria-label="Start new chat"
          className="p-1 rounded hover:bg-accent transition-colors text-muted-foreground"
          title="Start new chat"
        >
          <Eraser className="h-3.5 w-3.5" />
        </button>

        {/* Panel state controls */}
        {onSetPanelState && (
          <div className="flex items-center gap-0.5" role="group" aria-label="Chat panel size">
            <button
              type="button"
              onClick={() => onSetPanelState('peek')}
              aria-label="Peek mode"
              aria-pressed={isPeek}
              className={`p-1 rounded hover:bg-accent transition-colors ${isPeek ? 'text-primary' : 'text-muted-foreground'}`}
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onSetPanelState(isCollapsed ? 'expanded' : 'collapsed')}
              aria-label={isCollapsed ? 'Expand chat' : 'Collapse chat'}
              aria-expanded={isExpanded}
              className="p-1 rounded hover:bg-accent transition-colors text-muted-foreground"
            >
              {isCollapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
        )}

        {/* Compact toggle if no onSetPanelState (simple expand/collapse) */}
        {!onSetPanelState && onTogglePanel && (
          <button
            type="button"
            onClick={onTogglePanel}
            aria-label={isCollapsed ? 'Expand chat' : 'Collapse chat'}
            aria-expanded={isExpanded}
            className="p-1 rounded hover:bg-accent transition-colors text-muted-foreground"
          >
            {isCollapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>

      {/* ── Body (hidden when collapsed) ─────────────────────────────────────── */}
      {!isCollapsed && (
        <>
          <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3 min-h-0 [-webkit-overflow-scrolling:touch] [touch-action:pan-y]" aria-live="polite" aria-label="Chat messages">
            <InvitationInbox />
            <HeldEmailsPanel />
            {introGreeting && (
              <div className="flex justify-start">
                <div className="max-w-[85%] rounded-lg bg-accent px-3 py-2 text-sm text-accent-foreground">{introGreeting}</div>
              </div>
            )}

            {messages.length === 0 && !isLoading && !introGreeting && (
              <p className="text-xs text-muted-foreground text-center mt-6">
                Try: "Schedule a study session tomorrow at 3pm" or "I have a paper due Friday, needs 6 hours"
              </p>
            )}

            {messages.map((msg, i) => {
              // Rehydrate an email-draft card from persisted messages: the live
              // `display` element can't be serialized, so on reload we rebuild
              // the card from draftMeta (or by parsing draft-shaped content)
              // instead of dumping the raw "To:/Subject:/body" text.
              const draft = msg.draftMeta ?? (!msg.display ? emailDraftFromContent(msg.content) : null)
              if (draft) {
                return (
                  <div key={i} className="flex justify-start">
                    <div className="max-w-[85%]"><EmailDraftCard draft={draft} /></div>
                  </div>
                )
              }
              // Same rehydration story as the draft card above.
              if (msg.reminderMeta) {
                return (
                  <div key={i} className="flex justify-start">
                    <div className="max-w-[85%]"><ReminderPickerCard meta={msg.reminderMeta} /></div>
                  </div>
                )
              }
              return (
                <div key={i} className={`flex ${msg.role === 'assistant' ? 'justify-start' : 'justify-end'}`}>
                  <div
                    className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${
                      msg.role === 'assistant'
                        ? 'bg-accent text-accent-foreground'
                        : 'bg-primary text-primary-foreground'
                    }`}
                  >
                    {msg.display ?? msg.content}
                  </div>
                </div>
              )
            })}

            {/* Single-event proposal card (M1) */}
            {pendingProposal && (
              <div className="border border-border rounded-lg p-3 bg-muted/40 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Calendar className="h-3 w-3" />
                  Proposed Event
                </div>
                <div className="text-sm space-y-0.5">
                  <div className="font-medium">{pendingProposal.intent.event.title ?? 'Calendar event'}</div>
                  {pendingProposal.intent.action === 'create' ? (
                    <>
                      <div className="text-muted-foreground text-xs">
                        {pendingProposal.intent.event.date} · {pendingProposal.intent.event.all_day || !pendingProposal.intent.event.start_time
                          ? 'All day'
                          : `${pendingProposal.intent.event.start_time}–${pendingProposal.intent.event.end_time}`}
                      </div>
                      {pendingProposal.intent.event.location && (
                        <div className="text-muted-foreground text-xs">{pendingProposal.intent.event.location}</div>
                      )}
                    </>
                  ) : (
                    <div className="text-muted-foreground text-xs">
                      {pendingProposal.intent.action === 'update' ? 'Update existing event' : 'Cancel existing event'}
                    </div>
                  )}
                </div>
                <div className="flex gap-2 pt-1">
                  <Button size="sm" onClick={handleConfirm} disabled={isLoading} className="h-7 gap-1 text-xs">
                    <Check className="h-3 w-3" /> {pendingProposal.availabilityOverride ? 'Confirm anyway' : 'Confirm'}
                  </Button>
                  <Button size="sm" variant="outline" onClick={handleCancel} disabled={isLoading} className="h-7 gap-1 text-xs">
                    <X className="h-3 w-3" /> Cancel
                  </Button>
                </div>
              </div>
            )}

            {/* Conflict card — from direct write path */}
            {pendingConflict && (
              <div className="border border-amber-200 dark:border-amber-800 rounded-lg p-3 bg-amber-50/60 dark:bg-amber-950/40 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-300">
                  <span>⚠</span>
                  Schedule Conflict
                </div>
                <div className="text-sm text-amber-800 dark:text-amber-200">{pendingConflict.message}</div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {pendingConflict.suggestedTime && (
                    <Button
                      size="sm"
                      onClick={handleUseSuggestedTime}
                      disabled={isLoading}
                      className="h-7 gap-1 text-xs"
                    >
                      Reschedule ? {pendingConflict.suggestedTime.display}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleForceSchedule}
                    disabled={isLoading}
                    className="h-7 gap-1 text-xs border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300"
                  >
                    Confirm
                  </Button>
                  <Button size="sm" variant="outline" onClick={handleConflictCancel} disabled={isLoading} className="h-7 gap-1 text-xs">
                    <X className="h-3 w-3" /> Cancel
                  </Button>
                </div>
              </div>
            )}

            {/* Workflow card — multi-step progress */}
            {pendingWorkflow && (
              <WorkflowProgressCard
                key={pendingWorkflow.workflowId}
                workflow={pendingWorkflow}
                disabled={isLoading}
                onConfirm={(stepId) => handleWorkflowAction(stepId === 'all' ? 'confirm_all' : 'confirm', stepId === 'all' ? undefined : stepId)}
                onSkip={(stepId) => handleWorkflowAction('skip', stepId)}
                onCancel={() => handleWorkflowAction('cancel')}
                onResolveConflict={(stepId, resolution) => handleWorkflowAction('resolve_conflict', stepId, resolution)}
                onScheduleAnyway={choices => handleWorkflowAction('confirm_all', undefined, undefined, true, choices)}
                onPickAnotherTime={handlePickAnotherTime}
              />
            )}

            {/* Automation clarification card — inbox provider selection */}
            {pendingAutomationPrompt && (
              <div className="border border-border rounded-lg p-3 bg-muted/40 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Bot className="h-3 w-3" />
                  Agent task clarification
                </div>
                <div className="text-sm">{automationClarificationQuestion ?? 'Which inbox should I clean?'}</div>
                {automationClarificationOptions.length > 0 ? (
                  <div className="flex gap-2 pt-1">
                    {automationClarificationOptions.map((option) => (
                      <Button
                        key={option.value}
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        disabled={isAutomationSubmitting}
                        onClick={() => void draftAutomationTask(pendingAutomationPrompt, option.value)}
                      >
                        {option.label}
                      </Button>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground">
                    Connect Gmail or Outlook in integrations, then retry.
                  </div>
                )}
                <div className="pt-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs text-destructive hover:text-destructive"
                    disabled={isAutomationSubmitting}
                    onClick={clearAutomationDraftState}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {/* Automation execution card */}
            {pendingAutomationDraft && (
              <div className="border border-border rounded-lg p-3 bg-muted/40 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Bot className="h-3 w-3" />
                  Agent task ready
                </div>
                <div className="text-sm">{pendingAutomationDraft.name}</div>
                <div className="text-xs text-muted-foreground">
                  Target inbox: {pendingAutomationDraft.inboxProvider === 'google' ? 'Gmail (Google)' : 'Outlook (Microsoft)'}
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-muted-foreground">Mode:</span>
                  <Button
                    size="sm"
                    variant={pendingAutomationDraft.cleanupMode === 'safe' ? 'default' : 'outline'}
                    className="h-6 text-[11px] px-2"
                    disabled={isAutomationSubmitting}
                    onClick={() => setPendingAutomationDraft((prev) => prev ? { ...prev, cleanupMode: 'safe' } : prev)}
                  >
                    Safe
                  </Button>
                  <Button
                    size="sm"
                    variant={pendingAutomationDraft.cleanupMode === 'deep' ? 'default' : 'outline'}
                    className="h-6 text-[11px] px-2"
                    disabled={isAutomationSubmitting}
                    onClick={() => setPendingAutomationDraft((prev) => prev ? { ...prev, cleanupMode: 'deep' } : prev)}
                  >
                    Deep (HIGH confirm)
                  </Button>
                </div>
                <div className="text-xs text-muted-foreground">
                  Steps: {pendingAutomationDraft.steps.map((s) => `${s.contract} [${s.risk}]`).join(' -> ')}
                </div>
                <div className="flex gap-2 pt-1">
                  <Button
                    size="sm"
                    className="h-7 gap-1 text-xs"
                    disabled={isAutomationSubmitting}
                    onClick={() => void executePendingAutomation()}
                  >
                    <Check className="h-3 w-3" />
                    Execute
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    disabled={isAutomationSubmitting}
                    onClick={clearAutomationDraftState}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {/* Multi-block card (M4) — one block at a time */}
            {currentBlock && (
              <div className="border border-border rounded-lg p-3 bg-muted/40 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    <BookOpen className="h-3 w-3" />
                    Block {blockConfirmIndex + 1} of {pendingBlocks!.length}
                  </div>
                  <span className="text-xs text-muted-foreground">{confirmedCount} confirmed so far</span>
                </div>
                <div className="text-sm space-y-0.5">
                  <div className="font-medium">{currentBlock.title}</div>
                  <div className="text-muted-foreground text-xs">
                    {currentBlock.start_time_iso.slice(0, 10)} · {currentBlock.start_time_iso.slice(11, 16)}–{currentBlock.end_time_iso.slice(11, 16)}
                  </div>
                  <div className="text-muted-foreground text-xs">{currentBlock.description}</div>
                </div>
                <div className="flex gap-2 pt-1">
                  <Button size="sm" onClick={handleBlockConfirm} disabled={isLoading} className="h-7 gap-1 text-xs">
                    <Check className="h-3 w-3" /> Confirm this block
                  </Button>
                  <Button size="sm" variant="outline" onClick={handleBlockSkip} disabled={isLoading} className="h-7 text-xs">
                    Skip
                  </Button>
                  <Button size="sm" variant="ghost" onClick={handleCancelAll} disabled={isLoading} className="h-7 gap-1 text-xs text-destructive hover:text-destructive">
                    <X className="h-3 w-3" /> Cancel all
                  </Button>
                </div>
              </div>
            )}

            {usageLimit ? (
              <PlanLimitNotice limit={usageLimit} compact onDismiss={() => setUsageLimit(null)} />
            ) : null}

            {/* Scroll anchor */}
            <div ref={messagesEndRef} />
          </div>

          {/* max-md:pl-14 clears the fixed bottom-left mobile nav FAB so it
              cannot cover the attachment button. */}
          <form onSubmit={handleSubmit} className="w-full relative flex flex-col gap-1.5 shrink-0 max-md:pl-14">
            <input
              ref={attachmentInputRef}
              type="file"
              multiple
              accept={CHAT_ATTACHMENT_ACCEPT}
              className="hidden"
              onChange={(event) => {
                handleAttachmentSelection(event.currentTarget.files)
                event.currentTarget.value = ''
              }}
            />

            {(chatAttachments.length > 0 || attachmentError) && (
              <div className="flex flex-wrap items-center gap-1.5 px-1" aria-live="polite">
                {chatAttachments.map((file, index) => (
                  <span
                    key={`${file.name}-${file.size}-${file.lastModified}`}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-background/95 px-2.5 py-1 text-xs shadow-sm"
                  >
                    <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
                    <span className="max-w-52 truncate">{file.name}</span>
                    <span className="shrink-0 text-muted-foreground">{formatChatAttachmentSize(file.size)}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setChatAttachments((current) => current.filter((_, candidateIndex) => candidateIndex !== index))
                        setAttachmentError(null)
                      }}
                      className="rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      aria-label={`Remove ${file.name}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                {attachmentError && (
                  <span className="text-xs text-destructive">{attachmentError}</span>
                )}
              </div>
            )}

            {/* Meeting Recorder Bubble above the pill */}
            {isMeetingUploadPending && (
              <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 z-30 bg-background/95 backdrop-blur border border-border rounded-2xl shadow-xl p-3 w-80 max-w-sm flex flex-col gap-2 animate-in fade-in slide-in-from-bottom-2 duration-200">
                <div className="flex items-center justify-between text-xs text-muted-foreground font-medium px-1">
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    <span className="h-2 w-2 rounded-full bg-amber-500 animate-ping" />
                    Recording Paused ({meetingMinutes}:{meetingSeconds})
                  </span>
                  <span>Ask before recording others</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-8 rounded-full text-xs font-medium"
                    disabled={isMeetingRecorderBusy}
                    onClick={() => void resumeMeetingRecording()}
                  >
                    <Circle className="mr-1.5 h-3 w-3 fill-current" />
                    Resume
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 rounded-full text-xs font-medium"
                    disabled={isMeetingRecorderBusy}
                    onClick={() => void sendMeetingRecording()}
                  >
                    <Send className="mr-1.5 h-3 w-3" />
                    Send
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-8 rounded-full text-xs font-medium text-destructive hover:text-destructive hover:bg-destructive/10"
                    disabled={isMeetingRecorderBusy}
                    onClick={() => void deleteMeetingRecording()}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            )}

            {/* The Pill Bar */}
            <div className="rounded-2xl border border-border bg-background/95 backdrop-blur shadow-lg px-3 py-1.5 flex items-center gap-2 w-full">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Add attachment"
                title="Add attachment"
                onClick={() => attachmentInputRef.current?.click()}
                className="h-9 w-9 shrink-0 rounded-full hover:bg-accent"
              >
                <Plus className="h-4 w-4" />
              </Button>

              {/* Meeting Recorder Button */}
              <Button
                type="button"
                size="icon"
                variant={isMeetingRecording ? 'destructive' : 'ghost'}
                disabled={isMeetingRecorderBusy || isMeetingUploadPending}
                onClick={handleMeetingRecorderToggle}
                aria-label={meetingRecorderAction === 'stop_recording' ? 'Stop meeting recording' : 'Start meeting recording'}
                title={meetingRecorderAction === 'stop_recording' ? 'Stop meeting recording' : 'Start meeting recording'}
                className="h-9 w-9 shrink-0 rounded-full hover:bg-accent"
              >
                {isMeetingRecorderBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isMeetingRecording ? (
                  <Square className="h-4 w-4 fill-current animate-pulse text-destructive-foreground" />
                ) : (
                  <Circle className="h-4 w-4 fill-current text-muted-foreground" />
                )}
              </Button>

              {isVoiceNoteRecording ? (
                <div className="flex min-w-0 flex-1 items-center gap-2 px-2 text-sm text-muted-foreground">
                  <span className="shrink-0 text-xs font-medium">Recording</span>
                  <div className="flex h-8 min-w-0 flex-1 items-center gap-0.5" aria-hidden="true">
                    {Array.from({ length: 18 }, (_, index) => (
                      <span
                        key={index}
                        className="w-0.5 animate-pulse rounded-full bg-primary/80"
                        style={{
                          height: `${8 + ((index * 7) % 18)}px`,
                          animationDelay: `${index * 35}ms`,
                        }}
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <Input
                  value={inputValue}
                  onChange={e => setInputValue(e.target.value)}
                  placeholder={
                    pendingProposal
                      ? 'Confirm or cancel above first'
                      : pendingConflict
                        ? 'Resolve conflict above first'
                        : pendingWorkflow
                          ? 'Complete workflow steps first'
                          : pendingBlocks
                            ? 'Finish reviewing blocks first'
                            : 'Ask anything...'
                  }
                  className="min-w-0 flex-1 border-0 bg-transparent px-2 text-sm shadow-none focus-visible:ring-0"
                  disabled={isBusy}
                  aria-label="Chat message input"
                  data-chat-input="true"
                />
              )}

              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={isBusy || isVoiceSpeaking || (isVoiceListening && !isVoiceNoteRecording)}
                onClick={() => {
                  if (isVoiceNoteRecording) {
                    handleVoiceToggleListening()
                    return
                  }
                  startInlineVoiceRequest('voice_note')
                }}
                aria-label={isVoiceNoteRecording ? 'Stop voice note' : 'Voice note'}
                title={isVoiceNoteRecording ? 'Stop voice note' : 'Voice note'}
                className="h-9 w-9 shrink-0 rounded-full hover:bg-accent"
              >
                {isVoiceNoteRecording ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-4 w-4" />}
              </Button>

              <Button
                type={primaryChatAction === 'send' ? 'submit' : 'button'}
                size="icon"
                disabled={isBusy || (primaryChatAction === 'voice_mode' && isVoiceSpeaking)}
                onClick={primaryChatAction === 'send' ? undefined : () => {
                  if (isVoiceModeActive) {
                    handleVoiceToggleListening()
                    return
                  }
                  startInlineVoiceRequest('voice_mode')
                }}
                aria-label={primaryChatAction === 'send' ? 'Send message' : isVoiceModeActive ? 'Stop voice mode' : 'Start voice mode'}
                title={primaryChatAction === 'send' ? 'Send message' : isVoiceModeActive ? 'Stop voice mode' : 'Start voice mode'}
                className="h-9 w-9 shrink-0 rounded-full bg-primary text-primary-foreground hover:opacity-90 animate-in fade-in zoom-in-50"
              >
                {primaryChatAction === 'send'
                  ? <Send className="h-4 w-4" />
                  : isVoiceModeActive
                    ? <Square className="h-4 w-4 fill-current" />
                    : <AudioLines className="h-4 w-4" />}
              </Button>
            </div>

            <div className="flex flex-wrap justify-between gap-x-2 px-3 pb-1.5 empty:hidden">
              {!isMeetingRecording && !isMeetingUploadPending && <CreditHint kind="meeting_transcription" label="Record" />}
              {primaryChatAction === 'send' && <CreditHint kind="ai_scheduling" label="Send" />}
            </div>
            {(voiceErrorMessage || meetingRecorderError || isVoiceListening || isVoiceTranscribing || isVoiceSpeaking || isMeetingRecording || isMeetingUploadPending) && (
              <p className={`mt-1 px-2 text-[11px] ${voiceErrorMessage || meetingRecorderError ? 'text-destructive' : 'text-muted-foreground'}`}>
                {voiceErrorMessage ?? meetingRecorderError ?? (isMeetingRecording ? `Recording meeting ${meetingMinutes}:${meetingSeconds}` : isMeetingUploadPending ? 'Recording paused. Resume, send, or delete it.' : voiceStatusMessage)}
              </p>
            )}
          </form>
        </>
      )}
      </div>

      {voiceDialogOpen && (
        <VoiceAssistantDialog
          open={voiceDialogOpen}
          onOpenChange={handleVoiceDialogOpenChange}
          interactionMode={voiceInteractionMode}
          onInteractionModeChange={setVoiceInteractionMode}
          playbackEnabled={voicePlaybackEnabled}
          onPlaybackEnabledChange={setVoicePlaybackEnabled}
          playbackEngine={voicePlaybackEngine}
          onPlaybackEngineChange={setVoicePlaybackEngine}
          transcript={voiceTranscript}
          interimTranscript={voiceInterimTranscript}
          statusMessage={voiceStatusMessage}
          errorMessage={voiceErrorMessage}
          lastAssistantMessage={lastAssistantMessage}
          captureSupported={mediaRecorderSupported || speechRecognitionSupported}
          recognitionSupported={speechRecognitionSupported}
          browserPlaybackSupported={browserPlaybackSupported}
          isListening={isVoiceListening}
          isSpeaking={isVoiceSpeaking}
          isTranscribing={isVoiceTranscribing}
          isAssistantWorking={isLoading || isAutomationSubmitting}
          inputBlocked={voiceInputBlocked}
          onToggleListening={handleVoiceToggleListening}
          onSendTranscript={() => void handleVoiceSendTranscript()}
          onStopPlayback={stopVoicePlayback}
          onDismissError={() => setVoiceErrorMessage(null)}
          jarvisMode={jarvisMode}
          onAutoResumeListening={handleVoiceToggleListening}
          onExitJarvisMode={handleExitJarvisMode}
        />
      )}
    </>
  )
}
