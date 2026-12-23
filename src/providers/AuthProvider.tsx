'use client'

import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { getOAuthProviderAuthorizationOptions, type SignInProviderId } from '@/lib/auth/signinProviders'
import { buildWebOAuthCallbackUrl } from '@/lib/auth/signinRedirect'
import { desktopExternalSignIn, withDesktopHandoff } from '@/lib/auth/desktopSignIn'
import type { User } from '@supabase/supabase-js'

export type OAuthSignInProvider = SignInProviderId
export type SignInOutcome = 'redirect' | 'browser'

interface AuthContextType {
  user: User | null
  loading: boolean
  /** 'browser' when the desktop app sent sign-in to the person's browser (DSK-011). */
  signIn: (returnTo?: string, provider?: OAuthSignInProvider) => Promise<SignInOutcome>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  signIn: async () => 'redirect',
  signOut: async () => {},
})

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  // useMemo ensures the same client instance is reused across re-renders,
  // preventing multiple GoTrueClient instances and the resulting auth loop.
  const supabase = useMemo(() => createClient(), [])

  useEffect(() => {
    const initializeAuth = async () => {
      try {
        const { data: { session }, error } = await supabase.auth.getSession()
        if (error) throw error

        setUser(session?.user ?? null)
        setLoading(false)

        const { data: { subscription } } = supabase.auth.onAuthStateChange(
          (_event, session) => {
            setUser(session?.user ?? null)
            setLoading(false)
          }
        )

        return () => {
          subscription.unsubscribe()
        }
      } catch (error) {
        console.error('Error initializing auth:', error)
        setUser(null)
        setLoading(false)
      }
    }

    initializeAuth()
  }, [supabase.auth])

  useEffect(() => {
    if (loading) return
    const bridge = (window as Window & { scholarcal?: { accountChanged?: (id: string | null) => void } }).scholarcal
    bridge?.accountChanged?.(user?.id ?? null)
  }, [loading, user?.id])

  const signIn = async (returnTo = '/dashboard', provider: OAuthSignInProvider = 'google'): Promise<SignInOutcome> => {
    try {
      const configuredOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim()
      const browserOrigin = window.location.origin
      const callbackUrl = buildWebOAuthCallbackUrl(configuredOrigin || browserOrigin, returnTo, provider, browserOrigin)

      // DSK-011: in the Mac desktop app, sign in through the person's browser so
      // Touch ID passkeys work; the browser hands the result back to the app.
      const openInBrowser = desktopExternalSignIn(window)
      if (openInBrowser) {
        const { data, error: signInError } = await supabase.auth.signInWithOAuth({
          provider,
          options: {
            redirectTo: withDesktopHandoff(callbackUrl),
            skipBrowserRedirect: true,
            ...getOAuthProviderAuthorizationOptions(provider),
          },
        })
        if (signInError) throw signInError
        if (!data?.url) throw new Error('Sign in failed: no sign-in page to open')
        if (await openInBrowser(data.url)) return 'browser'
        // The shell refused (for example an older build): sign in here instead.
      }

      const { error: signInError } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: callbackUrl,
          ...getOAuthProviderAuthorizationOptions(provider),
        },
      })
      if (signInError) throw signInError
      return 'redirect'
    } catch (error) {
      console.error('Error signing in:', error)
      throw error
    }
  }

  const signOut = async () => {
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' }) // SEC-017: this browser only
      if (error) throw error
    } catch (error) {
      console.error('Error signing out:', error)
      throw error
    }
  }

  return (
    <AuthContext.Provider value={{ user, loading, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
