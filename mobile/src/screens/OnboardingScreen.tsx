import { useEffect, useState } from 'react'
import { App as CapacitorApp } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import { Share } from '@capacitor/share'
import {
  CalendarDays, AudioLines, NotebookPen, MoreHorizontal,
  Check,
  Copy,
  Loader2,
} from 'lucide-react'
import {
  CURRENT_MOBILE_ONBOARDING_VERSION,
  ONBOARDING_STEPS,
  connectedCalendarNote,
  nextStep,
  oauthReturnStatus,
  showsPrimaryButton,
  stepPosition,
  type OnboardingStepId,
} from '../lib/onboardingSteps'
import { API_ORIGIN, apiJson, patchJson, postJson } from '../lib/api'
import { calendarFeedUrl } from '../lib/pairingLink'
import { enableDeviceReminders } from '../lib/native'
import { canvasCalendarPageUrl, checkCanvasFeedLink } from '../../../lib/integrations/canvasFeedLinks'
import {
  guessCanvasHost,
  looksLikeDomain,
  searchUniversities,
  type University,
} from '../lib/universitySearch'
import { RobotStudio } from '../../../src/components/robot/RobotStudio'
import { PairingSheet } from '../components/PairingSheet'

/**
 * The app's first run.
 *
 * Its real job is the first card: nobody has ever been asked for notification
 * permission on this platform, because the only switch lived in Settings behind
 * More. Everything after it is orientation, and every step can be skipped —
 * an intro that cannot be escaped is worse than none.
 */
export function OnboardingScreen({ feedToken, onDone }: {
  /** The account's existing iCal token, if it already has one. */
  feedToken: string | null
  onDone: () => void
}) {
  const [showSetup, setShowSetup] = useState(false)
  const [stepId, setStepId] = useState<OnboardingStepId>('reminders')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [school, setSchool] = useState('')
  // The Canvas host once a school is chosen, kept apart from what is typed so
  // the field can show a name while the link uses an address.
  const [canvasHost, setCanvasHost] = useState('')
  // The feed link pasted back after visiting Canvas. Subscribing here closes
  // the loop in the app; it used to send people to the web to finish.
  const [canvasFeed, setCanvasFeed] = useState('')
  const [copied, setCopied] = useState(false)
  const [showPairing, setShowPairing] = useState(false)
  // Once a step's action has done its job the primary button becomes Next, so
  // the way forward is the same button they just pressed rather than a Skip
  // that reads like giving up on something already done.
  const [actionDone, setActionDone] = useState(false)
  const [token, setToken] = useState<string | null>(feedToken)

  const step = ONBOARDING_STEPS.find((item) => item.id === stepId) ?? ONBOARDING_STEPS[0]
  const position = stepPosition(stepId)

  // ONB-011: the calendar card checks what is connected when it opens and
  // again whenever the OAuth sheet comes back, so a finished connection turns
  // the card's button into Next instead of leaving only Skip.
  useEffect(() => {
    if (!showSetup || stepId !== 'calendar') return
    let active = true
    const recheck = () => {
      void apiJson<{ connections?: Array<{ provider: string; status: string }> }>('/api/integrations/status')
        .then((status) => {
          const connected = connectedCalendarNote(status.connections)
          if (!active || !connected) return
          setNote(connected)
          setActionDone(true)
        })
        .catch(() => undefined)
    }
    recheck()
    const handles = [
      CapacitorApp.addListener('appUrlOpen', ({ url }) => {
        const result = oauthReturnStatus(url)
        if (result === 'error' && active) setNote('That sign-in did not finish. Try again, or Skip for now.')
        if (result) recheck()
      }),
      Browser.addListener('browserFinished', recheck),
    ]
    return () => {
      active = false
      for (const handle of handles) void handle.then((listener) => listener.remove()).catch(() => undefined)
    }
  }, [showSetup, stepId])


  const advance = () => {
    setNote(null)
    setCopied(false)
    setActionDone(false)
    const next = nextStep(stepId)
    if (next) setStepId(next)
    else finish()
  }

  /**
   * Records that the intro is done.
   *
   * Failing to save is not worth trapping anyone over — they have already been
   * through it — so the screen closes regardless and the worst case is seeing
   * it once more.
   */
  const finish = () => {
    void patchJson('/api/settings', {
      mobile_onboarding_version: CURRENT_MOBILE_ONBOARDING_VERSION,
    }).catch(() => undefined)
    onDone()
  }

  const enableReminders = async () => {
    setBusy(true)
    setNote(null)
    try {
      setNote(await enableDeviceReminders())
      setActionDone(true)
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : 'Reminders could not be turned on.')
    } finally {
      setBusy(false)
    }
  }

  const connectCalendar = async (provider: 'google' | 'microsoft') => {
    setBusy(true)
    setNote(null)
    try {
      const result = await postJson<{ authorizationUrl: string }>(
        '/api/integrations/oauth/native/start',
        { provider, capability: 'calendar' },
      )
      await Browser.open({ url: result.authorizationUrl, presentationStyle: 'popover' })
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : 'Could not open the sign-in page.')
    } finally {
      setBusy(false)
    }
  }

  const chooseUniversity = (university: University) => {
    setSchool(university.name)
    setCanvasHost(university.canvas)
    setNote(null)
  }

  const openCanvas = async () => {
    // A chosen school wins. Otherwise work from whatever was typed: a known
    // school's own domain resolves to its real Canvas host, and anything else
    // gets the convention most institutions follow — said out loud as a guess,
    // because the list cannot cover every university on earth and a wrong host
    // would land someone on another institution's login page.
    const guess = canvasHost ? { host: canvasHost, guessed: false } : guessCanvasHost(school)
    if (!guess) {
      setNote('Pick your school above, or type its Canvas address like canvas.fau.edu.')
      return
    }
    const url = canvasCalendarPageUrl(guess.host)
    if (!url) {
      setNote('Could not read that address.')
      return
    }
    if (guess.guessed) {
      setNote(`We do not have your school listed, so we are trying ${guess.host}. If that is wrong, type the right address.`)
    }
    await Browser.open({ url, presentationStyle: 'popover' }).catch(() => {
      setNote('Could not open that address.')
    })
  }

  const subscribeCanvas = async () => {
    const check = checkCanvasFeedLink(canvasFeed)
    if (!check.ok) {
      // The usual mistake is pasting the calendar page's own address from the
      // browser bar, which is a web page and never syncs — so that case gets
      // its own sentence rather than a generic rejection.
      setNote(check.reason === 'calendar_page'
        ? 'That is the calendar page. Scroll to the bottom of it and tap Calendar Feed for the link that ends in .ics.'
        : check.reason === 'empty'
          ? 'Paste the Calendar Feed link from Canvas.'
          : 'That does not look like a calendar link.')
      return
    }
    setBusy(true)
    setNote(null)
    try {
      await postJson('/api/calendar/subscriptions', { url: check.url, name: school || 'Canvas' })
      setNote('Canvas is syncing. Your assignments will appear on the calendar.')
      setActionDone(true)
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : 'Could not add that feed.')
    } finally {
      setBusy(false)
    }
  }

  const copyFeed = async () => {
    setBusy(true)
    setNote(null)
    try {
      let current = token
      if (!current) {
        // Most accounts have no feed token until something asks for one.
        current = crypto.randomUUID()
        await patchJson('/api/settings', { feed_token: current })
        setToken(current)
      }
      const url = calendarFeedUrl(current)
      if (!url) throw new Error('Could not build your feed link.')
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setActionDone(true)
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : 'Could not copy your link.')
    } finally {
      setBusy(false)
    }
  }

  const shareInvite = async () => {
    setBusy(true)
    try {
      await Share.share({
        title: 'Join me on ScholarCal',
        text: 'I use ScholarCal to keep my classes, deadlines and notes in one place. Join me.',
        url: API_ORIGIN,
      })
      setActionDone(true)
    } catch {
      // Dismissing the share sheet throws; that is a choice, not a failure.
    } finally {
      setBusy(false)
    }
  }

  const runAction = () => {
    if (step.id === 'reminders') return void enableReminders()
    if (step.id === 'canvas') return void openCanvas()
    if (step.id === 'contacts') return setShowPairing(true)
    if (step.id === 'feed') return void copyFeed()
    if (step.id === 'invite') return void shareInvite()
  }

  if (!showSetup) return <main className="screen-content onboarding-screen">
    <div className="onboarding-card companion-welcome">
      <RobotStudio customizable={false} />
      <h1>Let’s get you settled.</h1>
      <p className="onboarding-body">I’m ScholarCal. Tap my face on your calendar whenever you want help scheduling.</p>
      <dl className="welcome-destinations">
        <div><dt><CalendarDays />Calendar</dt><dd>See your week and add events.</dd></div>
        <div><dt><AudioLines />Meetings</dt><dd>Record a meeting and revisit the transcript.</dd></div>
        <div><dt><NotebookPen />Notes</dt><dd>Capture ideas and study your flashcards.</dd></div>
        <div><dt><MoreHorizontal />More</dt><dd>Find Tasks, Contacts, and Settings.</dd></div>
      </dl>
      <button className="button primary full" onClick={finish}>Open my calendar</button>
      <button className="onboarding-exit" onClick={() => setShowSetup(true)}>Set up reminders and calendars</button>
    </div>
  </main>

  return <div className="screen-content onboarding-screen">
    <div className="onboarding-card">
      <div className="onboarding-scene"><RobotStudio />
        <span className="onboarding-step-art" key={step.id} aria-hidden="true">{({reminders:'🔔', calendar:'🗓️', canvas:'🎒', meetings:'🎙️', notes:'✏️', contacts:'🤝', feed:'🌱', invite:'💌'})[step.id]}</span>
      </div>
      <p className="eyebrow">{position.index} of {position.total}</p>
      <h1>{step.title}</h1>
      <p className="onboarding-body">{step.body}</p>

      {step.id === 'calendar' ? (
        <div className="onboarding-choices">
          <button className="button secondary" disabled={busy} onClick={() => void connectCalendar('google')}>Google</button>
          <button className="button secondary" disabled={busy} onClick={() => void connectCalendar('microsoft')}>Outlook</button>
        </div>
      ) : null}

      {step.id === 'canvas' ? (
        <div className="onboarding-search">
          <input
            className="onboarding-input"
            type="text"
            autoCapitalize="words"
            autoCorrect="off"
            placeholder="Your university"
            value={school}
            onChange={(event) => {
              setSchool(event.target.value)
              // Typing again abandons the previous pick, or the link would
              // still point at the school they changed their mind about.
              setCanvasHost('')
              setNote(null)
            }}
          />
          {/* Only while a name is still being typed: once a school is chosen,
              or an address is entered outright, there is nothing to suggest. */}
          {!canvasHost && school.trim() && !looksLikeDomain(school) ? (
            <ul className="onboarding-suggestions">
              {searchUniversities(school).map((university) => (
                <li key={university.name}>
                  <button type="button" onClick={() => chooseUniversity(university)}>
                    <strong>{university.name}</strong>
                    <small>{university.canvas}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {canvasHost ? <p className="onboarding-picked">Canvas: {canvasHost}</p> : null}

          <input
            className="onboarding-input"
            type="url"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            placeholder="Paste the Calendar Feed link"
            value={canvasFeed}
            onChange={(event) => { setCanvasFeed(event.target.value); setNote(null) }}
          />
          {canvasFeed.trim() ? (
            <button className="button primary full" disabled={busy} onClick={() => void subscribeCanvas()}>
              {busy ? <Loader2 className="spin" /> : null}
              Sync Canvas
            </button>
          ) : null}
        </div>
      ) : null}

      {note ? <p className="onboarding-note">{note}</p> : null}

      <div className="onboarding-actions">
        {showsPrimaryButton(step, actionDone) ? (
          <button
            className="button primary full"
            disabled={busy}
            onClick={actionDone ? advance : runAction}
          >
            {busy ? <Loader2 className="spin" /> : actionDone ? <Check /> : null}
            {actionDone
              ? (nextStep(stepId) ? 'Next' : 'Finish')
              : copied ? 'Copied \u2014 paste it in Apple Calendar' : step.action}
          </button>
        ) : null}
        {/* Hidden once the action is done: the primary button above is now the
            way forward, and offering Skip beside it asks the same question
            twice. */}
        {!actionDone ? (
          <button className="button secondary full" onClick={advance}>
            {nextStep(stepId) ? (step.action ? 'Skip' : 'Continue') : 'Finish'}
          </button>
        ) : null}
      </div>

      {/* Permission prompts appear once per install, so skipping this one is
          not simply postponing it — Settings is the only way back. */}
      {step.asksPermission ? (
        <p className="onboarding-fineprint">You can change this later in Settings, but iOS only asks once.</p>
      ) : null}
    </div>

    <button className="onboarding-exit" onClick={finish}>Skip the intro</button>

    {showPairing ? <PairingSheet onClose={() => setShowPairing(false)} /> : null}
  </div>
}
