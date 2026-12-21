'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { PrepEvent, PrepKind } from '../../../lib/companion/prepCards'
import {
  appendTurns,
  askResultTurn,
  clarifyQuestion,
  groupAgendaByDay,
  normalizeQuestion,
  startsInLabel,
  type AssistantTurn,
  type ChatTurn,
  type ClarifyOption,
} from './chatState'
import { loadPrep, type PrepState } from './prepClient'
import { attachmentProblem, CompanionAgentClient, routeCompanionQuestion, type CompanionChatRoute } from './agentClient'
import { CHAT_ATTACHMENT_ACCEPT } from '../../../lib/assistant/chatAttachments'
import { startsWithEmoji } from '../../../lib/calendar/eventEmoji'

export type AgendaItem = {
  id: string
  title: string
  starts: number
  ends?: number
  /** Set for exams, meetings and classes that can get prep cards (CMP-010). */
  prep?: { event: PrepEvent; kind: PrepKind } | null
  /** NTF-015 theme emoji from lib/calendar/eventEmoji. */
  emoji?: string
}

const chip = 'mx-0.5 inline-block max-w-[10rem] truncate rounded-full border bg-muted px-1.5 align-baseline text-[11px] leading-4'

/**
 * CMP-008: the companion's "Ask ScholarCal" chat. Questions about what was said
 * in a meeting are answered from POST /api/companion/ask (API-014) with [M#]
 * citations shown as meeting chips. CMP-023: everything else goes to the
 * ScholarCal assistant, so the chat can schedule, read attached files and
 * search the web. History lives only in this component, so it is gone when
 * the panel reloads.
 */
export type CompanionAskRequest = { id: number; question: string }

export function CompanionChat({ request, onRequestTaken, onPickingFile, autoFocus = false }: {
  request?: CompanionAskRequest | null
  /** Called once the request is accepted, so the owner can drop it and a remount never asks it again. */
  onRequestTaken?: (id: number) => void
  /** CMP-023: the file picker takes focus, so the panel must not hide while it is open. */
  onPickingFile?: (active: boolean) => void
  autoFocus?: boolean
} = {}) {
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [draft, setDraft] = useState('')
  const [asking, setAsking] = useState<CompanionChatRoute | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [fileError, setFileError] = useState<string | null>(null)
  const inFlight = useRef<AbortController | null>(null)
  const scroller = useRef<HTMLDivElement | null>(null)
  const follow = useRef(true)
  const input = useRef<HTMLTextAreaElement | null>(null)
  const picker = useRef<HTMLInputElement | null>(null)
  // The text read from the last attached files, kept so a follow-up ("add those") still sees them.
  const attachmentContext = useRef<string | undefined>(undefined)
  const client = useMemo(() => new CompanionAgentClient(
    (path, init) => fetch(path, init),
    typeof window === 'undefined' ? 'https://scholarcal.com' : window.location.origin,
    { timezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone || undefined, sessionId: crypto.randomUUID() },
  ), [])

  useEffect(() => () => inFlight.current?.abort(), [])
  useEffect(() => { if (autoFocus) input.current?.focus() }, [autoFocus])
  // Closing the picker without choosing fires "cancel" (no change event).
  useEffect(() => {
    const element = picker.current
    if (!element || !onPickingFile) return
    const release = () => onPickingFile(false)
    element.addEventListener('cancel', release)
    return () => element.removeEventListener('cancel', release)
  }, [onPickingFile])
  useEffect(() => {
    const box = scroller.current
    if (box && follow.current) box.scrollTop = box.scrollHeight
  }, [turns, asking])
  // Grow the box with what is typed, up to about five lines, then scroll inside it.
  useEffect(() => {
    const box = input.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = Math.min(box.scrollHeight, 112) + 'px'
  }, [draft])
  // CMP-019: a question picked from the live insights is asked here. Keyed by
  // id so picking the same question twice asks it twice.
  const handled = useRef<number | null>(null)
  useEffect(() => {
    if (!request || handled.current === request.id) return
    handled.current = request.id
    onRequestTaken?.(request.id)
    const question = normalizeQuestion(request.question)
    if (question) void ask(question, { fromInsight: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.id])

  async function run(route: CompanionChatRoute, work: (signal: AbortSignal) => Promise<AssistantTurn | null>) {
    const controller = new AbortController()
    inFlight.current = controller
    setAsking(route)
    follow.current = true
    let turn: AssistantTurn | null
    try {
      turn = await work(controller.signal)
    } catch {
      if (controller.signal.aborted) return
      turn = askResultTurn(0, null, window.location.origin)
    } finally {
      if (inFlight.current === controller) inFlight.current = null
      setAsking(null)
    }
    if (turn) setTurns((history) => appendTurns(history, turn!))
  }

  async function ask(question: string, options: { fromInsight?: boolean; attach?: File[] } = {}) {
    if (asking) return
    const attach = options.attach ?? []
    const route = routeCompanionQuestion(question, { fromInsight: options.fromInsight, hasAttachments: attach.length > 0 })
    const history = turns
    const shown = attach.length ? `${question}\n📎 ${attach.map((file) => file.name).join(', ')}` : question
    setTurns((current) => appendTurns(current, { role: 'user', text: shown }))
    await run(route, async (signal) => {
      if (route === 'meetings') {
        const res = await fetch('/api/companion/ask', {
          method: 'POST', signal, cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question }),
        })
        const body = await res.json().catch(() => null)
        return askResultTurn(res.status, body, window.location.origin)
      }
      if (attach.length) {
        const read = await client.readAttachments(attach, signal)
        if (!read.ok) return { role: 'assistant', kind: 'error', text: read.error, actionHref: null, actionLabel: null }
        attachmentContext.current = read.context
      }
      return client.ask(question, history, attachmentContext.current, signal)
    })
  }

  function submit(event?: React.FormEvent) {
    event?.preventDefault()
    const typed = normalizeQuestion(draft)
    const attach = files
    const question = typed ?? (attach.length ? 'Read these files and add any dates, deadlines or events in them to my calendar.' : null)
    if (!question || asking) return
    setDraft('')
    setFiles([])
    setFileError(null)
    void ask(question, { attach })
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  function pickFiles() {
    onPickingFile?.(true)
    picker.current?.click()
  }

  function filesPicked(event: React.ChangeEvent<HTMLInputElement>) {
    onPickingFile?.(false)
    const picked = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!picked.length) return
    const next = [...files, ...picked]
    const problem = attachmentProblem(next)
    setFileError(problem)
    if (!problem) setFiles(next)
    input.current?.focus()
  }

  function pick(option: ClarifyOption, index: number) {
    const previous = [...turns.slice(0, index)].reverse().find((turn) => turn.role === 'user')
    if (previous?.role === 'user') void ask(clarifyQuestion(previous.text, option), { fromInsight: true })
  }

  function decide(index: number, accept: boolean) {
    const turn = turns[index]
    if (asking || turn?.role !== 'assistant' || turn.kind !== 'agent' || !turn.confirm) return
    const action = turn.confirm
    // One answer per proposal: clear this card, and every card for the same workflow.
    const sameProposal = (item: ChatTurn, i: number) => item.role === 'assistant' && item.kind === 'agent' && item.confirm !== null
      && (i === index || (action.kind === 'workflow' && item.confirm.kind === 'workflow' && item.confirm.workflowId === action.workflowId))
    setTurns((history) => history.map((item, i) => sameProposal(item, i) && item.role === 'assistant' && item.kind === 'agent' ? { ...item, confirm: null } : item))
    if (!accept) {
      void run('assistant', async (signal) => ({ role: 'assistant', kind: 'agent', text: await client.decline(action, signal), sources: [], confirm: null, link: null }))
      return
    }
    void run('assistant', (signal) => client.confirm(action, signal))
  }

  return <section aria-label="Ask ScholarCal" className="flex flex-col">
    {(turns.length > 0 || asking) && <div ref={scroller} tabIndex={0} aria-label="Conversation"
      className="max-h-64 space-y-1.5 overflow-y-auto overscroll-contain px-2.5 pt-2 text-[13px] focus-visible:outline-none" aria-live="polite"
      onScroll={(event) => {
        const box = event.currentTarget
        follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24
      }}>
      {turns.map((turn, index) => turn.role === 'user'
        ? <p key={index} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-xl rounded-br-sm bg-primary px-2.5 py-1 text-primary-foreground">{turn.text}</p>
        : <div key={index} className="max-w-[94%] space-y-1 rounded-xl rounded-bl-sm bg-muted/60 px-2.5 py-1.5">
          {turn.kind === 'answer' ? <>
            <p className="whitespace-pre-wrap leading-snug">{turn.segments.map((segment, i) => segment.type === 'text'
              ? <React.Fragment key={i}>{segment.text}</React.Fragment>
              : segment.href
                ? <a key={i} href={segment.href} target="_blank" rel="noreferrer" title={segment.title} className={chip + ' hover:bg-accent'}>{segment.title}</a>
                : <span key={i} title={segment.title} className={chip}>{segment.title}</span>)}</p>
            {turn.clarify && <div className="space-y-1">
              <p className="text-[11px] text-muted-foreground">{turn.clarify.question}</p>
              <div className="flex flex-wrap gap-1">{turn.clarify.options.map((option) =>
                <Button key={option.ref} size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={Boolean(asking)}
                  onClick={() => pick(option, index)}>{option.label}</Button>)}</div>
            </div>}
            {turn.indexPending && <p className="text-[11px] text-muted-foreground">Your newest meetings are still being indexed.</p>}
          </> : turn.kind === 'agent' ? <>
            <p className="whitespace-pre-wrap break-words leading-snug">{turn.text}</p>
            {turn.sources.length > 0 && <div className="flex flex-wrap">{turn.sources.map((source) =>
              <a key={source.href} href={source.href} target="_blank" rel="noreferrer" title={source.href} className={chip + ' hover:bg-accent'}>{source.title}</a>)}</div>}
            {turn.confirm && <div className="flex gap-1">
              <Button size="sm" className="h-6 px-2 text-[11px]" disabled={Boolean(asking)} onClick={() => decide(index, true)}>{turn.confirm.label}</Button>
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={Boolean(asking)} onClick={() => decide(index, false)}>Cancel</Button>
            </div>}
            {turn.link && <a className="text-[11px] font-medium underline" href={turn.link.href} target="_blank" rel="noreferrer">{turn.link.label}</a>}
          </> : <>
            <p className="leading-snug">{turn.text}</p>
            {turn.actionHref && turn.actionLabel && <a className="text-[11px] font-medium underline" href={turn.actionHref}
              target="_blank" rel="noreferrer">{turn.actionLabel}</a>}
          </>}
        </div>)}
      {asking && <p className="text-[11px] text-muted-foreground" role="status">{asking === 'meetings' ? 'Looking through your meetings…' : 'Working on it…'}</p>}
    </div>}
    {(files.length > 0 || fileError) && <div className="flex flex-wrap items-center gap-1 px-2.5 pt-2">
      {files.map((file, i) => <span key={file.name + i} className={chip + ' flex items-center gap-1'} title={file.name}>
        <span className="truncate">{file.name}</span>
        <button type="button" aria-label={'Remove ' + file.name} className="text-muted-foreground hover:text-foreground"
          onClick={() => setFiles((current) => current.filter((_, j) => j !== i))}>×</button>
      </span>)}
      {fileError && <p role="alert" className="w-full text-[11px] text-destructive">{fileError}</p>}
    </div>}
    <form onSubmit={submit} className="flex items-end gap-1.5 p-2">
      <input ref={picker} type="file" multiple accept={CHAT_ATTACHMENT_ACCEPT} className="hidden" onChange={filesPicked}
        aria-hidden="true" tabIndex={-1} />
      <button type="button" onClick={pickFiles} disabled={Boolean(asking)} aria-label="Attach a file" title="Attach a PDF, image, text, CSV or .ics file"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-[15px] text-muted-foreground hover:bg-accent disabled:opacity-50">
        <span aria-hidden="true">📎</span>
      </button>
      <textarea ref={input} value={draft} rows={1} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} maxLength={1000}
        aria-label="Ask ScholarCal" placeholder="Ask or schedule anything…"
        className="max-h-28 min-h-8 min-w-0 flex-1 resize-none overflow-y-auto rounded-2xl border bg-background px-3 py-1.5 text-[13px] leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      <Button type="submit" size="sm" className="h-8 rounded-full px-3" disabled={Boolean(asking) || (!draft.trim() && files.length === 0)}>Send</Button>
    </form>
  </section>
}

function PrepCards({ state }: { state: PrepState }) {
  if (state.status === 'loading') return <p className="text-[11px] text-muted-foreground">Finding your notes…</p>
  if (state.status === 'no_notes') return <p className="text-[11px] text-muted-foreground">No notes for this yet.</p>
  if (state.status === 'upgrade') return <p className="text-[11px] text-muted-foreground">Prep cards are included with ScholarCal Pro.</p>
  if (state.status === 'error') return <p className="text-[11px] text-muted-foreground">{state.message}</p>
  return <ul className="space-y-1">
    {state.cards.map((card, i) => <li key={i} className="rounded-lg border bg-background px-2 py-1 text-[12px] leading-snug">
      <span className="font-medium">{card.front}</span> → {card.back}
      {card.source.href
        ? <a className={chip + ' ml-1 text-muted-foreground hover:bg-accent'} href={card.source.href} target="_blank" rel="noreferrer" title={card.source.title}>{card.source.title}</a>
        : <span className={chip + ' ml-1 text-muted-foreground'} title={card.source.title}>{card.source.title}</span>}
    </li>)}
  </ul>
}

/**
 * CMP-008 at-a-glance agenda: today and the next few days grouped by day,
 * one compact row per event, a countdown on the next one, and a Prep expander
 * on exams, meetings and classes (CMP-010).
 */
export function CompanionAgenda({ items, userId, canRecord, onRecord, openPrep, prepAllowed }: {
  items: AgendaItem[]
  userId: string
  canRecord: boolean
  onRecord: (item: AgendaItem) => void
  /** An event whose cards should open (from the prep reminder bubble). */
  openPrep: { id: string; at: number } | null
  prepAllowed: boolean
}) {
  const [now, setNow] = useState(() => Date.now())
  const [expanded, setExpanded] = useState<string | null>(null)
  const [prep, setPrep] = useState<Record<string, PrepState>>({})
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => { if (openPrep) toggle(openPrep.id, true) }, [openPrep]) // eslint-disable-line react-hooks/exhaustive-deps

  function toggle(id: string, open = expanded !== id) {
    setExpanded(open ? id : null)
    const item = items.find((candidate) => candidate.id === id)
    if (!open || !item?.prep || prep[id]?.status === 'cards' || prep[id]?.status === 'loading') return
    setPrep((current) => ({ ...current, [id]: { status: 'loading' } }))
    void loadPrep(userId, item.prep.event).then((state) => setPrep((current) => ({ ...current, [id]: state })))
  }

  if (!items.length) return <p className="px-3 py-2 text-[12px] text-muted-foreground">Nothing on your calendar for the next few days.</p>
  const current = items.find((item) => item.starts <= now && (item.ends ?? item.starts) > now)
  const next = items.find((item) => item.starts > now)
  const target = current ?? next
  return <section aria-label="Up next" className="max-h-60 overflow-y-auto px-2.5 py-1.5">
    {groupAgendaByDay(items, now).map((group) => <div key={group.key}>
      <h3 className="sticky top-0 bg-background/95 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{group.label}</h3>
      <ul>
        {group.items.map((item) => <li key={item.id} className="py-0.5">
          <div className="flex items-baseline gap-2 text-[12.5px]">
            <span className="w-14 shrink-0 tabular-nums text-muted-foreground">
              {new Date(item.starts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </span>
            <span className={'min-w-0 flex-1 truncate' + (item === target ? ' font-medium' : '')} title={item.title}>
              {item.emoji && !startsWithEmoji(item.title) && <span aria-hidden="true">{item.emoji} </span>}{item.title}
            </span>
            {item === current && <span className="shrink-0 text-[11px] text-emerald-500">now</span>}
            {item === next && !current && <span className="shrink-0 text-[11px] tabular-nums text-primary">{startsInLabel(item.starts, now)}</span>}
            {item.prep && prepAllowed && <button type="button" aria-expanded={expanded === item.id}
              className="shrink-0 rounded-full border px-1.5 text-[10px] leading-4 text-muted-foreground hover:bg-accent"
              onClick={() => toggle(item.id)}>Prep</button>}
            {item === target && canRecord && <button type="button" title="Record this meeting"
              className="shrink-0 rounded-full border px-1.5 text-[10px] leading-4 text-red-500 hover:bg-accent"
              onClick={() => onRecord(item)}>● Rec</button>}
          </div>
          {expanded === item.id && prep[item.id] && <div className="ml-16 mt-0.5"><PrepCards state={prep[item.id]} /></div>}
        </li>)}
      </ul>
    </div>)}
  </section>
}
