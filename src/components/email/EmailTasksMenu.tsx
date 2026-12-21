'use client'

import { useEffect, useRef, useState } from 'react'
import { Mail, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import {
  EMAIL_TASK_PRESETS,
  type CleanupMode,
  type EmailTaskPreset,
  summarizeRunResult,
} from './emailTaskPresets'
import { fetchInboxBetaFlag } from './inboxBetaFlag'

type InboxProvider = 'google' | 'microsoft'

type ProviderOption = {
  value: InboxProvider
  label: string
}

type EmailTaskState = {
  status: 'idle' | 'drafting' | 'needs_provider' | 'running' | 'awaiting_confirmation' | 'completed' | 'error'
  message?: string
  prompt?: string
  cleanupMode?: CleanupMode
  options?: ProviderOption[]
  runId?: string
  automationId?: string
}

const GOOGLE_INBOX_RECONNECT_URL = '/api/integrations/google/connect?scope=inbox'

const POLL_INTERVAL_MS = 2500
const RUN_TIMEOUT_MS = 120_000

/**
 * Inbox cleanup tasks (archive read mail, mark all read, delete junk, custom).
 * Every one of them reads and modifies the inbox, so it is an inbox-beta
 * feature (SEC-009) and lives in Settings → Integrations as "Inbox (beta)",
 * not in the main sidebar (MAIL-016). Renders nothing for users who are not
 * on the allowlist.
 */
export function EmailTasksMenu() {
  const [customOpen, setCustomOpen] = useState(false)
  const [customPrompt, setCustomPrompt] = useState('')
  const [state, setState] = useState<EmailTaskState>({ status: 'idle' })
  const pollerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearPollers = () => {
    if (pollerRef.current) {
      clearInterval(pollerRef.current)
      pollerRef.current = null
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
  }

  useEffect(() => clearPollers, [])

  // Inbox cleanup needs restricted Gmail scopes, limited to the inbox beta
  // allowlist (SEC-009). Hidden until the server says this user is on it.
  const [inboxBeta, setInboxBeta] = useState(false)
  useEffect(() => {
    let cancelled = false
    void fetchInboxBetaFlag().then((allowed) => {
      if (!cancelled) setInboxBeta(allowed)
    })
    return () => { cancelled = true }
  }, [])

  const monitorRun = (runId: string) => {
    clearPollers()

    const poll = async () => {
      const res = await fetch(`/api/automations/runs/${runId}`, { credentials: 'include' })
      if (!res.ok) return
      const data = await res.json().catch(() => ({})) as {
        run?: { status?: string; error?: string | null }
        summary?: { affected?: number; archived?: number; marked_read?: number; trashed?: number; completed_steps?: number; total_steps?: number }
      }
      const status = data.run?.status
      const summary = data.summary ?? {}
      const progress = typeof summary.completed_steps === 'number' && typeof summary.total_steps === 'number'
        ? `${summary.completed_steps}/${summary.total_steps}`
        : null

      if (status === 'failed') {
        clearPollers()
        setState((prev) => ({
          ...prev,
          status: 'error',
          runId,
          message: data.run?.error ?? 'Email task failed.',
        }))
        return
      }

      if (status === 'awaiting_confirmation') {
        clearPollers()
        setState((prev) => ({
          ...prev,
          status: 'awaiting_confirmation',
          runId,
          message: 'This task includes a protected action (e.g. moving mail to trash). Approve to continue.',
        }))
        return
      }

      if (status === 'completed') {
        clearPollers()
        setState((prev) => ({
          ...prev,
          status: 'completed',
          runId,
          message: summarizeRunResult(summary),
        }))
        return
      }

      setState((prev) => ({
        ...prev,
        status: 'running',
        runId,
        message: progress ? `Running email task (${progress} steps complete)...` : 'Running email task...',
      }))
    }

    void poll()
    pollerRef.current = setInterval(() => void poll(), POLL_INTERVAL_MS)
    timeoutRef.current = setTimeout(() => {
      clearPollers()
      setState((prev) => ({
        ...prev,
        status: 'error',
        runId,
        message: 'Email task timed out. Check automation history before retrying.',
      }))
    }, RUN_TIMEOUT_MS)
  }

  const runEmailTask = async ({
    prompt,
    cleanupMode,
    inboxProvider,
  }: {
    prompt: string
    cleanupMode: CleanupMode
    inboxProvider?: InboxProvider
  }) => {
    clearPollers()
    setState({ status: 'drafting', message: 'Preparing email task...', prompt, cleanupMode })

    try {
      const draftRes = await fetch('/api/automations/nlp', {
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
      const draftData = await draftRes.json().catch(() => ({}))
      if (!draftRes.ok) throw new Error(draftData.error ?? 'Failed to prepare email task.')

      if (draftData.requires_clarification) {
        setState({
          status: 'needs_provider',
          message: draftData.clarification?.question ?? 'Which inbox should I use?',
          prompt,
          cleanupMode,
          options: (draftData.clarification?.options ?? []) as ProviderOption[],
        })
        return
      }

      const createRes = await fetch('/api/automations/nlp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          prompt,
          create: true,
          cleanup_mode: cleanupMode,
          ...(inboxProvider ? { inbox_provider: inboxProvider } : {}),
        }),
      })
      const createData = await createRes.json().catch(() => ({}))
      if (!createRes.ok) throw new Error(createData.error ?? 'Failed to create email task.')

      if (createData.status === 'needs_input') {
        if (createData.clarification) {
          setState({
            status: 'needs_provider',
            message: createData.clarification.question ?? 'Which inbox should I use?',
            prompt,
            cleanupMode,
            options: (createData.clarification.options ?? []) as ProviderOption[],
          })
          return
        }
        // No clarification to answer — report the real blockers instead of
        // pretending an inbox choice would resolve it.
        const missingDetails = (Array.isArray(createData.missing) ? createData.missing : [])
          .filter((item: unknown): item is string => typeof item === 'string' && !item.startsWith('upgrade_required:'))
        setState({
          status: 'error',
          message: createData.upgrade?.message
            ?? (missingDetails.length > 0
              ? `This task needs more detail: ${missingDetails.join('; ')}`
              : 'This email task is not supported yet.'),
          prompt,
          cleanupMode,
        })
        return
      }

      const automationId = createData.automation?.id as string | undefined
      if (!automationId) throw new Error('Email task was created without an automation ID.')

      const activateRes = await fetch(`/api/automations/${automationId}/activate`, {
        method: 'POST',
        credentials: 'include',
      })
      const activateData = await activateRes.json().catch(() => ({}))
      if (!activateRes.ok) throw new Error(activateData.error ?? 'Failed to activate email task.')

      const runRes = await fetch(`/api/automations/${automationId}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          trigger_source: 'email_tasks_menu',
          input_payload: { origin: 'email_tasks_menu', prompt },
        }),
      })
      const runData = await runRes.json().catch(() => ({}))
      if (!runRes.ok) throw new Error(runData.error ?? 'Failed to start email task.')

      const runId = runData.run?.id as string | undefined
      setState({
        status: 'running',
        message: 'Started. Running email task...',
        prompt,
        cleanupMode,
        runId,
        automationId,
      })
      if (runId) monitorRun(runId)
    } catch (error) {
      setState({
        status: 'error',
        message: error instanceof Error ? error.message : 'Failed to run email task.',
        prompt,
        cleanupMode,
      })
    }
  }

  const confirmProtectedRun = async (action: 'approve' | 'reject') => {
    const { runId, automationId } = state
    if (!runId || !automationId) return
    setState((prev) => ({
      ...prev,
      status: 'running',
      message: action === 'approve' ? 'Approved. Running the protected action...' : 'Cancelling...',
    }))
    try {
      const res = await fetch(`/api/automations/${automationId}/runs/${runId}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Failed to submit the confirmation.')
      if (action === 'reject') {
        clearPollers()
        setState((prev) => ({
          ...prev,
          status: 'completed',
          message: 'Protected action cancelled. Nothing was changed.',
        }))
        return
      }
      monitorRun(runId)
    } catch (error) {
      setState((prev) => ({
        ...prev,
        status: 'error',
        message: error instanceof Error ? error.message : 'Failed to submit the confirmation.',
      }))
    }
  }

  const handlePreset = (preset: EmailTaskPreset) => {
    if (preset.requiresConfirmation) {
      const confirmed = window.confirm('This email task can move matching mail to trash. Continue?')
      if (!confirmed) return
    }
    void runEmailTask({ prompt: preset.prompt, cleanupMode: preset.cleanup_mode })
  }

  const runCustom = () => {
    const prompt = customPrompt.trim()
    if (!prompt) return
    void runEmailTask({ prompt, cleanupMode: 'safe' })
  }

  const busy = state.status === 'drafting' || state.status === 'running'

  if (!inboxBeta) return null

  return (
    <div className="rounded-lg border p-4 space-y-3" data-tour="email-tasks">
      <div className="flex items-center gap-3">
        <div className="h-9 w-9 rounded-md bg-muted flex items-center justify-center">
          <Mail className="h-4 w-4" />
        </div>
        <div>
          <p className="text-sm font-medium">Inbox (beta)</p>
          <p className="text-xs text-muted-foreground">
            Email tasks that clean up your connected Gmail inbox. Limited beta: they need inbox read access.
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <div className="grid gap-1 sm:grid-cols-2">
          {EMAIL_TASK_PRESETS.map((preset) => (
            <Button
              key={preset.id}
              type="button"
              size="sm"
              variant="outline"
              className="h-auto min-h-7 justify-start px-2 py-1 text-left text-[11px]"
              disabled={busy}
              onClick={() => handlePreset(preset)}
            >
              {preset.label}
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            variant={customOpen ? 'secondary' : 'outline'}
            className="h-7 justify-start px-2 text-[11px]"
            onClick={() => setCustomOpen((value) => !value)}
          >
            Custom...
          </Button>
        </div>

        {customOpen && (
          <div className="flex gap-1">
            <Input
              value={customPrompt}
              onChange={(event) => setCustomPrompt(event.target.value)}
              placeholder="Describe the email task..."
              className="h-8 text-xs"
              onKeyDown={(event) => {
                if (event.key === 'Enter') runCustom()
              }}
            />
            <Button type="button" size="sm" className="h-8 px-2 text-[11px]" disabled={busy || !customPrompt.trim()} onClick={runCustom}>
              Run
            </Button>
          </div>
        )}

        {state.status === 'awaiting_confirmation' && (
          <div className="rounded border p-2 space-y-1">
            <div className="text-[11px] text-muted-foreground">{state.message}</div>
            <div className="flex gap-1">
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="h-7 px-2 text-[11px]"
                onClick={() => void confirmProtectedRun('approve')}
              >
                Approve &amp; run
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                onClick={() => void confirmProtectedRun('reject')}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        {state.status === 'needs_provider' && (state.options?.length ?? 0) > 0 && (
          <div className="rounded border p-2 space-y-1">
            <div className="text-[11px] text-muted-foreground">{state.message ?? 'Which inbox?'}</div>
            <div className="flex gap-1">
              {state.options?.map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => void runEmailTask({
                    prompt: state.prompt ?? '',
                    cleanupMode: state.cleanupMode ?? 'safe',
                    inboxProvider: option.value,
                  })}
                >
                  {option.label}
                </Button>
              ))}
            </div>
          </div>
        )}

        {state.message && state.status !== 'awaiting_confirmation' && (
          <div className={cn(
            'rounded border px-2 py-1 text-[11px] leading-snug',
            state.status === 'error'
              ? 'bg-red-50 text-red-700 border-red-200'
              : state.status === 'completed'
                ? 'bg-green-50 text-green-700 border-green-200'
                : 'bg-blue-50 text-blue-700 border-blue-200',
          )}>
            {busy && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}
            {state.message}
            {state.status === 'error' && /reconnect google/i.test(state.message) && (
              <a
                href={GOOGLE_INBOX_RECONNECT_URL}
                className="ml-1 underline font-medium"
              >
                Reconnect Google
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
