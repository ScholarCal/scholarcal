'use client'

import { useFormTrap } from '@/components/FormTrap'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronRight, X } from 'lucide-react'
import { CalendarCompanion } from './CalendarCompanion'
import { starters, type View } from '@/lib/marketing/shared'
import { footerLift } from '@/lib/marketing/chatWidgetPosition'
import './assistantGlow.css'

async function request(body: object, headers: Record<string, string> = {}) {
  const response = await fetch('/api/chat/public', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-site-chat': '1', ...headers },
    body: JSON.stringify(body),
  })
  if (!response.ok)
    throw Error(
      response.status === 429
        ? 'Please wait before asking again.'
        : 'Chat is unavailable. Try again shortly.',
    )
  return response
}
export function MarketingChatWidget() {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<View>()
  const trap = useFormTrap(open && view?.signedIn === false)
  const [draft, setDraft] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [partial, setPartial] = useState('')
  const bottom = useRef<HTMLDivElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const sequence = useRef(0)
  const [lift, setLift] = useState(0)
  useEffect(() => {
    const footer = document.querySelector<HTMLElement>('[data-marketing-footer]')
    if (!footer) return
    let frame = 0
    const update = () => {
      frame = 0
      setLift(footerLift(footer.getBoundingClientRect().top, window.innerHeight))
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [])
  const read = useCallback(async () => {
    const id = ++sequence.current
    try {
      const data = await (await request({ read: true })).json()
      if (id === sequence.current) {
        setView(data)
        setError('')
      }
    } catch {
      if (id === sequence.current) setError('Couldn’t load chat. Please retry.')
    }
  }, [])
  useEffect(() => {
    if (!open || busy) return
    void read()
    const timer = setInterval(
      () => {
        if (!document.hidden) void read()
      },
      view?.pending ? 3000 : 20000,
    )
    return () => {
      clearInterval(timer)
    }
  }, [open, busy, view?.pending, read])
  useEffect(() => {
    if (view?.messages.length) bottom.current?.scrollIntoView({ block: 'nearest' })
  }, [view?.messages.length, partial])
  async function send(text: string) {
    if (!text.trim() || busy || !view) return
    sequence.current++
    setBusy(true)
    setDraft('')
    setError('')
    setView((v) => v && { ...v, messages: [...v.messages, { role: 'visitor', text }] })
    try {
      const response = await request({ text, email: email.trim() || undefined }, trap.headers())
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += value
        const lines = buffer.split('\n')
        buffer = lines.pop()!
        for (const line of lines) {
          const event = JSON.parse(line)
          if (event.error) throw Error('We couldn’t finish that reply. Please retry.')
          if (event.token) setPartial((s) => s + event.token)
          if (event.view) setView(event.view)
        }
      }
    } catch (e) {
      setDraft(text)
      setError(e instanceof Error ? e.message : 'Please retry.')
    } finally {
      setBusy(false)
      setPartial('')
    }
  }
  async function checkout(plan_key: string) {
    if (busy || !view?.signedIn) return
    setBusy(true)
    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan_key,
          success_url: location.origin + '/settings?tab=billing',
          cancel_url: location.origin + '/pricing',
        }),
      })
      const { url } = await res.json()
      if (!res.ok || new URL(url).origin !== 'https://checkout.stripe.com') throw Error()
      location.assign(url)
    } catch {
      setError('Checkout unavailable. Please try Pricing.')
    } finally {
      setBusy(false)
    }
  }
  function close() {
    setOpen(false)
    launcher.current?.focus()
  }
  const messages = view?.messages ?? []
  const link =
    'mt-2 inline-flex items-center gap-1 rounded-lg bg-[#a3fadc] px-3 py-2 text-xs font-semibold text-[#142a31]'
  return (
    <div
      className="fixed bottom-5 right-4 z-50 sm:bottom-7 sm:right-7"
      style={!open && lift ? { transform: `translateY(-${lift}px)` } : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <button
        ref={launcher}
        type="button"
        aria-expanded={open}
        aria-controls="site-assistant"
        data-site-assistant
        onClick={() => setOpen(true)}
        className={
          'relative h-14 items-center justify-center gap-2 rounded-full font-semibold ' +
          (open ? 'hidden' : 'flex')
        }
      >
        <CalendarCompanion compact /> Ask me
      </button>
      {open && (
        <section
          id="site-assistant"
          role="dialog"
          aria-label="Ask ScholarCal"
          className="flex max-h-[calc(100dvh-2.5rem)] w-[min(390px,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#101922] text-sm text-slate-100 shadow-2xl"
        >
          <header className="flex items-center gap-3 border-b border-white/10 bg-[#15232e] px-4 py-3">
            <CalendarCompanion compact />
            <div className="grow">
              <h2 className="font-semibold text-white">Ask ScholarCal</h2>
              <p className="text-xs text-[#a3fadc]">Sales &amp; support</p>
            </div>
            <button
              type="button"
              aria-label="Close chat"
              className="rounded-full p-2 hover:bg-white/10"
              onClick={close}
            >
              <X size={18} />
            </button>
          </header>
          <div
            className="max-h-[min(57dvh,490px)] space-y-3 overflow-y-auto overscroll-contain p-4"
            aria-live="polite"
          >
            {!messages.length ? (
              <>
                <p className="text-base font-medium">What can I help you plan?</p>
                <p className="text-sm text-slate-300">
                  Explore ScholarCal, compare plans or get help with your account.
                </p>
                <div className="space-y-1">
                  {starters.map((s) => (
                    <button
                      disabled={busy || !view}
                      type="button"
                      className="flex min-h-10 w-full items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[.03] px-3 py-2 text-left text-[13px] hover:border-[#a3fadc]/60 hover:bg-white/10"
                      key={s}
                      onClick={() => send(s)}
                    >
                      {s}
                      <ChevronRight className="shrink-0 text-[#a3fadc]" size={14} />
                    </button>
                  ))}
                </div>
              </>
            ) : (
              messages.map((m, i) => (
                <div
                  key={i}
                  className={
                    'w-fit max-w-[94%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 leading-relaxed ' +
                    (m.role === 'agent' ? 'bg-white/[.07]' : 'ml-auto bg-[#214946]')
                  }
                >
                  {m.text}
                  {!!m.links?.length && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {m.links.map((h) => (
                        <a key={h} href={h} className="text-xs text-[#a3fadc] underline">
                          {h === '/' ? 'Overview' : h.slice(1)}
                        </a>
                      ))}
                    </div>
                  )}
                  {m.action && (
                    <div>
                      {['pro_monthly', 'max_monthly'].includes(m.action.href) ? (
                        <button
                          className={link}
                          disabled={busy || !view}
                          onClick={() => checkout(m.action!.href)}
                        >
                          {m.action.label}
                        </button>
                      ) : (
                        <a className={link} href={m.action.href}>
                          {m.action.label}
                          <ChevronRight size={14} />
                        </a>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
            {busy && <div role="status">{partial || 'Checking…'}</div>}
            {error && (
              <p role="alert" className="text-amber-200">
                {error}{' '}
                <button className="underline" onClick={read}>
                  Retry
                </button>
              </p>
            )}
            <div ref={bottom} />
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void send(draft)
            }}
            className="space-y-2 border-t border-white/10 p-3"
          >
            {trap.field}
            {!view?.signedIn && (
              <details className="text-xs text-slate-300">
                <summary className="cursor-pointer">Add an email for a ticket (optional)</summary>
                <input
                  className="mt-2 w-full rounded-lg bg-white/10 p-2"
                  aria-label="Ticket email"
                  placeholder="Email address"
                  maxLength={254}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </details>
            )}
            <div className="flex items-center gap-2 rounded-2xl border border-white/15 bg-black/20 py-1.5 pl-3 pr-1.5 focus-within:border-[#a3fadc]">
              <input
                aria-label="Ask a question"
                className="min-w-0 grow bg-transparent text-base outline-none placeholder:text-slate-400 sm:text-sm"
                placeholder="Ask a question…"
                maxLength={1000}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button
                disabled={!view || !draft.trim() || busy}
                aria-label="Send question"
                className="rounded-xl bg-[#a3fadc] p-2 text-slate-900 disabled:opacity-50"
              >
                <ArrowUp size={18} />
              </button>
            </div>
            <a
              className="block text-center text-xs text-slate-300 hover:underline"
              href={view?.ticket ? '/help?ticket=' + view.ticket + '#feedback' : '/help#feedback'}
            >
              {view?.ticket ?? 'Report a bug or suggest something'}
            </a>
          </form>
        </section>
      )}
    </div>
  )
}
