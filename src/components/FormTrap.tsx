'use client'

import { createContext, useContext, useEffect, useRef, useState } from 'react'

const WatchForms = createContext(false)

export function FormWatchProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  return <WatchForms.Provider value={enabled}>{children}</WatchForms.Provider>
}

export function useFormTrap(active = true) {
  const enabled = useContext(WatchForms) && active
  const [submission, setSubmission] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  const token = useRef('')

  useEffect(() => {
    if (!enabled) return
    let current = true
    fetch('/api/form-token', { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (current && typeof data?.token === 'string' && /^[\w-]{1,120}\.[\w-]{43}$/.test(data.token)) token.current = data.token
      })
      .catch(() => {})
    return () => {
      current = false
      token.current = ''
    }
  }, [enabled, submission])

  function headers(): Record<string, string> {
    if (!enabled) return {}
    const value = token.current
    token.current = ''
    setSubmission(n => n + 1)
    return {
      ...(value && { 'x-form-token': value }),
      'x-form-marker': field.current?.value ? '1' : '0',
    }
  }

  return {
    headers,
    field: enabled ? (
      <div hidden inert aria-hidden="true">
        <input ref={field} name="entry_marker" type="text" tabIndex={-1} autoComplete="off"
          data-1p-ignore="" data-lpignore="true" data-bwignore="true" data-form-type="other" />
      </div>
    ) : null,
  }
}
