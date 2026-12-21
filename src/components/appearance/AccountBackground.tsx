'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
// Relative, not "@/": the Capacitor app imports this file and has no such alias.
import type { Background } from '../../../lib/appearance/schema'
import { appBackgroundCss } from '../../../lib/appearance/backgroundCss'

type Result = { background?: Background; show_in_apps?: boolean; version?: string; unchanged?: boolean }
export type AppearanceRequest = (path: string, init?: RequestInit) => Promise<Result>

const DEFAULT: Background = { type: 'preset', preset: 'default' }
const IDLE_STATUS = 'Syncs with your ScholarCal account.'

export async function webAppearanceRequest(path: string, init?: RequestInit): Promise<Result> {
  const response = await fetch(path, { ...init, credentials: 'include', headers: { 'Content-Type': 'application/json', ...init?.headers } })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Could not sync background.')
  return data
}

type AccountBackgroundState = {
  signedIn: boolean
  background: Background
  showInApps: boolean
  status: string
  busy: boolean
  save: (value: Background) => Promise<void>
  upload: (file?: File) => Promise<void>
  setShowInApps: (value: boolean) => Promise<void>
}

const Context = createContext<AccountBackgroundState | null>(null)

/**
 * The account background for this app: keeps it in sync and paints it.
 *
 * Mounted once around the app shell (web and mobile). It draws nothing itself,
 * so it adds no height above the calendar; the controls live in Settings
 * (`BackgroundPicker`) and read the same state from here instead of polling
 * a second time.
 */
export function AccountBackgroundProvider({
  userId,
  request = webAppearanceRequest,
  assetOrigin = '',
  children,
}: {
  userId?: string
  request?: AppearanceRequest
  assetOrigin?: string
  children: ReactNode
}) {
  const [background, setBackground] = useState<Background>(DEFAULT)
  const [showInApps, setShowInAppsState] = useState(true)
  const [status, setStatus] = useState(IDLE_STATUS)
  const [busy, setBusy] = useState(false)
  const revision = useRef(0)
  const version = useRef<string | undefined>(undefined)
  const currentUser = useRef(userId)
  currentUser.current = userId

  const apply = useCallback((result: Result) => {
    if (result.background) setBackground(result.background)
    if (typeof result.show_in_apps === 'boolean') setShowInAppsState(result.show_in_apps)
    version.current = result.version
  }, [])

  // Poll by version so image bytes only cross the network when they changed.
  useEffect(() => {
    let active = true
    version.current = undefined
    revision.current++
    setBackground(DEFAULT)
    setShowInAppsState(true)
    setStatus(IDLE_STATUS)
    async function refresh() {
      if (!userId || document.hidden) return
      const observed = revision.current
      try {
        const result = await request(`/api/appearance${version.current ? `?version=${encodeURIComponent(version.current)}` : ''}`)
        if (active && observed === revision.current && !result.unchanged) apply(result)
      } catch {
        if (active) setStatus('Background sync is unavailable. Try again shortly.')
      }
    }
    void refresh()
    const timer = setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [userId, request, apply])

  // Paint (or clear) the shell background.
  useEffect(() => {
    const image = appBackgroundCss(background, showInApps, assetOrigin)
    const root = document.documentElement
    root.style.setProperty('--scholarcal-background', image ?? 'none')
    root.toggleAttribute('data-scholarcal-background', Boolean(image))
    return () => { root.removeAttribute('data-scholarcal-background'); root.style.removeProperty('--scholarcal-background') }
  }, [background, showInApps, assetOrigin])

  const write = useCallback(async (init: RequestInit, pending: string, done: string) => {
    if (!userId) return
    const owner = userId
    const operation = ++revision.current
    setBusy(true)
    setStatus(pending)
    try {
      const result = await request('/api/appearance', init)
      if (currentUser.current !== owner || operation !== revision.current) return
      revision.current++
      apply(result)
      setStatus(done)
    } catch (error) {
      if (currentUser.current === owner) setStatus(error instanceof Error ? error.message : 'Could not save.')
    } finally {
      if (currentUser.current === owner) setBusy(false)
    }
  }, [userId, request, apply])

  const save = useCallback(async (value: Background) => {
    setBackground(value)
    await write({ method: 'PUT', body: JSON.stringify(value) }, 'Saving background…', 'Saved across ScholarCal and your extension.')
  }, [write])

  const setShowInApps = useCallback(async (value: boolean) => {
    setShowInAppsState(value)
    await write(
      { method: 'PATCH', body: JSON.stringify({ show_in_apps: value }) },
      'Saving…',
      value ? 'Your background now shows in the ScholarCal apps.' : 'The apps now use the plain theme. Your extension keeps the background.',
    )
  }, [write])

  const upload = useCallback(async (file?: File) => {
    if (!file) return
    const owner = userId
    let bitmap: ImageBitmap | undefined
    setBusy(true)
    try {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error('Choose a JPG, PNG or WebP image under 10 MB.')
      bitmap = await createImageBitmap(file)
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const data = canvas.toDataURL('image/webp', 0.8)
      if (data.length > 2800000) throw new Error('Choose a smaller image.')
      if (currentUser.current === owner) await save({ type: 'custom', data })
    } catch (error) {
      if (currentUser.current === owner) setStatus(error instanceof Error ? error.message : 'Could not load image.')
    } finally {
      bitmap?.close()
      if (currentUser.current === owner) setBusy(false)
    }
  }, [userId, save])

  const value = useMemo<AccountBackgroundState>(() => ({
    signedIn: Boolean(userId), background, showInApps, status, busy, save, upload, setShowInApps,
  }), [userId, background, showInApps, status, busy, save, upload, setShowInApps])

  return <Context.Provider value={value}>{children}</Context.Provider>
}

export function useAccountBackground(): AccountBackgroundState | null {
  return useContext(Context)
}
