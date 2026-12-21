import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from './lib/auth'
import { startSessionBootstrap, type BootstrapState } from './lib/sessionBootstrap'

interface AuthState {
  session: Session | null
  user: User | null
  loading: boolean
  /** A stored session is waiting for the network before it can be restored. */
  reconnecting: boolean
}

const AuthContext = createContext<AuthState>({ session: null, user: null, loading: true, reconnecting: false })

export function MobileAuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<BootstrapState>({ session: null, loading: true, reconnecting: false })

  useEffect(() => startSessionBootstrap({
    getSession: () => supabase.auth.getSession(),
    onAuthStateChange: (callback) => supabase.auth.onAuthStateChange(callback).data.subscription,
    publish: setState,
    wait: (ms) => new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); window.removeEventListener('online', done); resolve() }
      const timer = setTimeout(done, ms)
      window.addEventListener('online', done)
    }),
  }), [])

  const { session, loading, reconnecting } = state
  const value = useMemo(() => ({ session, user: session?.user ?? null, loading, reconnecting }), [session, loading, reconnecting])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useMobileAuth() {
  return useContext(AuthContext)
}
