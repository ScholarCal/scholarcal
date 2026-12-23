'use client'

import { WalletAuth } from '@/components/crypto/WalletAuth'
import { useAuth } from '@/providers/AuthProvider'
import type { OAuthSignInProvider } from '@/providers/AuthProvider'
import { useRouter, useSearchParams } from 'next/navigation'
import { BrandLogo } from '@/components/brand/BrandLogo'
import { Button } from '@/components/ui/button'
import { Suspense, useEffect, useState } from 'react'
import { resolveReturnTo } from '../../../lib/auth/signinRedirect'
import { getSignInProviders } from '../../../lib/auth/signinProviders'
import { describeSignInError } from '../../../lib/auth/signinErrors'

function GoogleIcon() {
  return (
    <svg className="h-5 w-5" aria-hidden="true" viewBox="0 0 24 24">
      <path
        d="M12.0003 4.75C13.7703 4.75 15.3553 5.36002 16.6053 6.54998L20.0303 3.125C17.9502 1.19 15.2353 0 12.0003 0C7.31028 0 3.25527 2.69 1.28027 6.60998L5.27028 9.70498C6.21525 6.86002 8.87028 4.75 12.0003 4.75Z"
        fill="#EA4335"
      />
      <path
        d="M23.49 12.275C23.49 11.49 23.415 10.73 23.3 10H12V14.51H18.47C18.18 15.99 17.34 17.25 16.08 18.1L19.945 21.1C22.2 19.01 23.49 15.92 23.49 12.275Z"
        fill="#4285F4"
      />
      <path
        d="M5.26498 14.2949C5.02498 13.5699 4.88501 12.7999 4.88501 11.9999C4.88501 11.1999 5.01998 10.4299 5.26498 9.70492L1.27498 6.60992C0.464981 8.22992 0 10.0599 0 11.9999C0 13.9399 0.464981 15.7699 1.27498 17.3899L5.26498 14.2949Z"
        fill="#FBBC05"
      />
      <path
        d="M12.0004 24C15.2354 24 17.9504 22.935 19.9454 21.095L16.0804 18.095C15.0054 18.82 13.6204 19.245 12.0004 19.245C8.87043 19.245 6.21543 17.135 5.27043 14.29L1.28043 17.385C3.25543 21.31 7.31043 24 12.0004 24Z"
        fill="#34A853"
      />
    </svg>
  )
}

function MicrosoftIcon() {
  return (
    <svg className="h-5 w-5" aria-hidden="true" viewBox="0 0 23 23">
      <rect x="1" y="1" width="10" height="10" fill="#F25022" />
      <rect x="12" y="1" width="10" height="10" fill="#7FBA00" />
      <rect x="1" y="12" width="10" height="10" fill="#00A4EF" />
      <rect x="12" y="12" width="10" height="10" fill="#FFB900" />
    </svg>
  )
}

function AppleIcon() {
  return (
    <svg className="h-5 w-5" aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
      <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
    </svg>
  )
}

function GitHubIcon() {
  return (
    <svg className="h-5 w-5" aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 .7a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2.23c-3.22.7-3.9-1.37-3.9-1.37-.52-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.7.08-.7 1.17.08 1.78 1.2 1.78 1.2 1.04 1.77 2.72 1.26 3.38.96.1-.75.4-1.26.74-1.55-2.57-.3-5.27-1.29-5.27-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.47.11-3.06 0 0 .97-.31 3.16 1.18a10.98 10.98 0 0 1 5.75 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.23 2.77.11 3.06.74.81 1.19 1.84 1.19 3.1 0 4.42-2.71 5.39-5.29 5.68.42.36.79 1.07.79 2.16v3.2c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .7Z" />
    </svg>
  )
}

const PROVIDER_ICONS: Record<OAuthSignInProvider, React.ComponentType> = {
  google: GoogleIcon,
  azure: MicrosoftIcon,
  apple: AppleIcon,
  github: GitHubIcon,
}

function SignInContent() {
  const { user, loading, signIn } = useAuth()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [redirectingTo, setRedirectingTo] = useState<OAuthSignInProvider | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [continueInBrowser, setContinueInBrowser] = useState(false)
  const providers = getSignInProviders()

  // Read any error forwarded from the callback route
  useEffect(() => {
    const callbackError = describeSignInError(searchParams)
    if (callbackError) {
      setError(callbackError)
    }
  }, [searchParams])

  // Already signed in → go to intended destination (or dashboard)
  useEffect(() => {
    if (!loading && user) {
      router.push(resolveReturnTo(searchParams))
    }
  }, [user, loading, router, searchParams])

  const handleSignIn = async (provider: OAuthSignInProvider) => {
    setRedirectingTo(provider)
    setError(null)
    setContinueInBrowser(false)
    try {
      const outcome = await signIn(resolveReturnTo(searchParams), provider)
      if (outcome === 'browser') {
        // DSK-011: the desktop app opened sign-in in the browser. Leave the
        // buttons usable in case the person closes that tab and tries again.
        setContinueInBrowser(true)
        setRedirectingTo(null)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed')
      setRedirectingTo(null)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-white" />
          <p className="text-sm">Checking authentication...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#070B14] text-white">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute left-1/2 top-[-18rem] h-[38rem] w-[38rem] -translate-x-1/2 rounded-full bg-[#4F8CFF]/14 blur-[140px]" />
        <div className="absolute bottom-[-22rem] right-[-14rem] h-[40rem] w-[40rem] rounded-full bg-[#8B5CF6]/12 blur-[150px]" />
      </div>
      {/* Header */}
      {/* Hidden on short viewports (e.g. the 420px desktop companion panel),
          where the fixed logo tile and V1 pill sat on top of the title. */}
      <header className="fixed left-0 right-0 top-8 z-10 flex flex-col items-center [@media(max-height:640px)]:hidden">
        <div className="relative flex items-center">
          <div className="relative grid h-[96px] w-[96px] place-items-center rounded-[28px] border border-white/10 bg-white/[0.035] shadow-[0_24px_80px_rgba(79,140,255,0.18)] backdrop-blur">
            <BrandLogo variant="mark" size={74} priority />
          </div>
          <span className="ml-3 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2.5 py-1 text-xs font-bold tracking-[0.16em] text-emerald-300">
            V1
          </span>
        </div>
      </header>

      {/* Main Content */}
      <div className="relative z-10 mx-auto flex min-h-screen w-[250px] flex-col justify-center py-6 [@media(min-height:641px)]:pt-40">
        <div className="text-center space-y-3 mb-6 max-w-[250px]">
          <h2 className="text-2xl font-bold">Welcome to ScholarCal<sup aria-hidden="true" className="ml-0.5 text-[0.5em] font-medium">™</sup></h2>
          <p className="text-sm text-gray-400">Sign in to access your personal AI scheduling agent</p>
        </div>

        <div className="w-[250px] flex flex-col gap-3">
          {providers.map((provider, index) => {
            const Icon = PROVIDER_ICONS[provider.id]
            const isPrimary = index === 0
            const isBusy = redirectingTo === provider.id
            return (
              <Button
                key={provider.id}
                onClick={() => handleSignIn(provider.id)}
                disabled={!provider.enabled || redirectingTo !== null}
                variant={isPrimary ? 'default' : 'outline'}
                className={
                  isPrimary
                    ? 'w-full !bg-white hover:!bg-gray-100 !text-black font-medium border-2 border-gray-200'
                    : 'w-full !bg-transparent hover:!bg-gray-900 !text-white border-gray-700 hover:border-gray-500 font-medium disabled:opacity-50'
                }
              >
                {isBusy ? (
                  <span className={isPrimary ? '!text-black font-medium' : undefined}>
                    Redirecting…
                  </span>
                ) : (
                  <div className="flex items-center justify-center gap-3">
                    <Icon />
                    <span className={isPrimary ? '!text-black font-medium' : undefined}>
                      {provider.label}
                    </span>
                    {provider.comingSoon && (
                      <span className="text-[10px] uppercase tracking-wide text-gray-500">
                        soon
                      </span>
                    )}
                  </div>
                )}
              </Button>
            )
          })}

          {/* WAL-003: always listed with the other sign-in buttons, styled like them. */}
          <WalletAuth buttonClassName="inline-flex h-9 w-full items-center justify-center rounded-md border px-4 py-2 text-sm shadow-sm transition-colors !bg-transparent hover:!bg-gray-900 !text-white border-gray-700 hover:border-gray-500 font-medium disabled:opacity-50" />
          {continueInBrowser && !error && (
            <p className="text-xs text-gray-300 text-center" role="status">
              Finish signing in in your browser (Touch ID works there). ScholarCal will open again when you&apos;re done.
            </p>
          )}

          {error && (
            <p className="text-xs text-red-400 text-center break-words">
              {error}
            </p>
          )}

          <p className="text-[11px] text-gray-500 text-center">
            Already have an account? Sign in as usual and link your wallet in Settings first.
          </p>
          <p className="text-[11px] text-gray-500 text-center">
            Want to use a different login? Sign in as usual first, then connect it in Settings → Account to keep your events.
          </p>
        </div>
      </div>
    </div>
  )
}

export default function SignInPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-black text-white flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-white" />
          <p className="text-sm">Loading...</p>
        </div>
      </div>
    }>
      <SignInContent />
    </Suspense>
  )
}
