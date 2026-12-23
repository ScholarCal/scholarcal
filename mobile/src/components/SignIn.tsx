import { useState } from 'react'
import { Browser } from '@capacitor/browser'
import { Apple, Github, LoaderCircle } from 'lucide-react'
import { authConfigured, signInWithEmailPassword, signInWithProvider, type NativeAuthProvider } from '../lib/auth'
import { API_ORIGIN } from '../lib/api'
import { startMetaMaskSignIn, startPhantomSignIn } from '../lib/walletSignIn'
import { RobotStudio } from '../../../src/components/robot/RobotStudio'

export function SignIn({ externalError }: { externalError?: string }) {
  const [busy, setBusy] = useState<NativeAuthProvider | 'phantom' | 'metamask' | null>(null)
  const [moreOptions, setMoreOptions] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [emailBusy, setEmailBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const signIn = async (provider: NativeAuthProvider) => {
    setBusy(provider)
    setError(null)
    try {
      await signInWithProvider(provider)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to start sign-in.')
    } finally {
      setBusy(null)
    }
  }

  // WAL-003: sign in inside the Phantom or MetaMask app, then land back here signed in.
  const signInWithWallet = async (wallet: 'phantom' | 'metamask') => {
    setBusy(wallet)
    setError(null)
    try {
      await (wallet === 'phantom' ? startPhantomSignIn() : startMetaMaskSignIn())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to start wallet sign-in.')
    } finally {
      setBusy(null)
    }
  }

  const signInWithEmail = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setEmailBusy(true)
    setError(null)
    try {
      await signInWithEmailPassword(email, password)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to sign in with email.')
    } finally {
      setEmailBusy(false)
    }
  }

  const openPublicPage = (path: '/terms' | '/privacy' | '/contact') => {
    void Browser.open({ url: `${API_ORIGIN}${path}`, presentationStyle: 'popover' })
  }

  return (
    <main className="sign-in safe-page">
      <div className="sign-in-brand"><RobotStudio customizable={false} /></div>
      <h1>Hi, I’m ScholarCal.</h1>
      <p className="muted sign-in-copy">Sign in to bring your calendar, meetings, and notes together.</p>
      <div className="sign-in-actions">
        <button className="button primary" disabled={!!busy || emailBusy || !authConfigured} onClick={() => void signIn('apple')}>
          {busy === 'apple' ? <LoaderCircle className="spin" size={18} /> : <Apple size={18} />} Continue with Apple
        </button>
        <button className="button secondary" disabled={!!busy || emailBusy || !authConfigured} onClick={() => void signIn('google')}>
          {busy === 'google' ? <LoaderCircle className="spin" size={18} /> : null} Continue with Google
        </button>
        <button className="onboarding-exit" aria-expanded={moreOptions} onClick={() => setMoreOptions(!moreOptions)}>More sign-in options</button>
        {moreOptions && <>
          <button className="button secondary" disabled={!!busy || emailBusy || !authConfigured} onClick={() => void signIn('azure')}>
            {busy === 'azure' ? <LoaderCircle className="spin" size={18} /> : null} Continue with Microsoft
          </button>
          <button className="button secondary" disabled={!!busy || emailBusy || !authConfigured} onClick={() => void signIn('github')}>
            {busy === 'github' ? <LoaderCircle className="spin" size={18} /> : <Github size={18} />} Continue with GitHub
          </button>
          <button className="button secondary" disabled={!!busy || emailBusy} onClick={() => void signInWithWallet('phantom')}>
            {busy === 'phantom' ? <LoaderCircle className="spin" size={18} /> : null} Continue with Phantom
          </button>
          <button className="button secondary" disabled={!!busy || emailBusy} onClick={() => void signInWithWallet('metamask')}>
            {busy === 'metamask' ? <LoaderCircle className="spin" size={18} /> : null} Continue with MetaMask
          </button>
          <button className="button secondary" disabled={!!busy || emailBusy || !authConfigured} onClick={() => setEmailOpen((value) => !value)}>
            {emailOpen ? 'Hide email sign in' : 'Sign in with email'}
          </button>
          {emailOpen ? <form className="email-sign-in" onSubmit={(event) => void signInWithEmail(event)}>
            <label>Email<input type="email" autoComplete="email" inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
            <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
            <button className="button primary" type="submit" disabled={emailBusy || !!busy || !email.trim() || !password}>
              {emailBusy ? <LoaderCircle className="spin" size={18} /> : null} Sign in
            </button>
            <small>Need an account? Continue with Google, Microsoft, Apple, or GitHub above.</small>
          </form> : null}
        </>}
      </div>
      {!authConfigured ? <div className="notice error">Sign-in is unavailable in this build. Please contact support.</div> : null}
      {(error || externalError) ? <div className="notice error" role="alert">{error || externalError}</div> : null}
      <p className="legal-copy">Signing in means you agree to ScholarCal’s <button type="button" onClick={() => openPublicPage('/terms')}>terms</button> and <button type="button" onClick={() => openPublicPage('/privacy')}>privacy policy</button>. <button type="button" onClick={() => openPublicPage('/contact')}>Contact support</button>. ScholarCal™ and the ScholarCal logo are our trademarks.</p>
    </main>
  )
}
