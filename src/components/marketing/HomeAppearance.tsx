'use client'

import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'

const palettes = { Sapphire: 0, Lagoon: -58, Amber: 168, Rose: 105 }
const defaults = { palette: 'Sapphire' as keyof typeof palettes, hue: 0, speed: 0.35, tint: '#7197d7' }
type Appearance = typeof defaults
const storageKey = 'scholarcal.homeAppearance'
const AppearanceContext = createContext({ settings: defaults, speed: 1, reduced: false, update: (_next: Appearance) => {} })

export function HomeAppearance({ children }: { children: ReactNode }) {
  const home = usePathname() === '/'
  const [settings, setSettings] = useState(defaults)
  const [reduced, setReduced] = useState(true)
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReduced(media.matches)
    sync()
    media.addEventListener('change', sync)
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '{}')
      setSettings({
        palette: Object.hasOwn(palettes, saved.palette) ? saved.palette : defaults.palette,
        speed: Number.isFinite(saved.speed) && saved.speed >= 0 && saved.speed <= 1 ? saved.speed : defaults.speed,
        hue: Number.isFinite(saved.hue) && Math.abs(saved.hue) <= 180 ? saved.hue : 0,
        tint: /^#[\da-f]{6}$/i.test(saved.tint) ? saved.tint : defaults.tint,
      })
    } catch {}
    return () => media.removeEventListener('change', sync)
  }, [])
  function update(next: Appearance) {
    setSettings(next)
    try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch {}
  }
  const speed = reduced ? 0 : home ? settings.speed : 1
  const style = home ? {
    '--scene-hue': (palettes[settings.palette] + settings.hue) + 'deg',
    '--page-tint': settings.tint, '--scene-pulse': (2 / (speed || 1)) + 's',
    '--scene-play': speed ? 'running' : 'paused',
  } as CSSProperties : undefined
  return <AppearanceContext.Provider value={{ settings, speed, reduced, update }}>
    <div className="marketing-shell relative flex min-h-screen flex-col text-foreground" data-home={home} style={style}>{children}</div>
  </AppearanceContext.Provider>
}

export function AppearanceControls() {
  const { settings, reduced, update } = useContext(AppearanceContext)
  return <details className="absolute right-4 top-3 z-30 rounded-lg border bg-background/95 px-3 py-2 text-sm shadow-sm">
    <summary className="cursor-pointer font-medium">Appearance</summary>
    <div className="mt-3 grid w-56 gap-3">
      <label className="flex items-center justify-between">Orb colors
        <select className="rounded border bg-background px-2 py-1" value={settings.palette}
          onChange={e => update({ ...settings, palette: e.target.value as Appearance['palette'] })}>
          {Object.keys(palettes).map(p => <option key={p}>{p}</option>)}
        </select>
      </label>
      <label className="grid">Hue · {settings.hue}°<input type="range" min="-180" max="180" value={settings.hue}
        onChange={e => update({ ...settings, hue: Number(e.target.value) })}/></label>
      <label className="flex items-center justify-between">Page tint<input type="color" value={settings.tint}
        onChange={e => update({ ...settings, tint: e.target.value })}/></label>
      <label className="grid">Motion · {reduced ? 'System reduced motion' : settings.speed ? Math.round(settings.speed * 100) + '%' : 'Paused'}
        <input type="range" disabled={reduced} min="0" max="1" step="0.05" value={settings.speed}
          onChange={e => update({ ...settings, speed: Number(e.target.value) })}/></label>
      <button className="justify-self-start underline" onClick={() => update(defaults)}>Reset appearance</button>
    </div>
  </details>
}

export function useSceneSpeed() { return useContext(AppearanceContext).speed }

// The scenes' original velocities are expressed per 60 Hz frame.
export function useSceneClock() {
  const speed = useSceneSpeed()
  const clock = useRef({ speed, wake: () => {} })
  useEffect(() => { clock.current.speed = speed; clock.current.wake() }, [speed])
  return clock
}

export function runScene(clock: ReturnType<typeof useSceneClock>, draw: (step: number) => void) {
  let frame = 0
  let previous = 0
  function tick(now: number) {
    frame = 0
    const elapsed = Math.min(now - previous, 100)
    if (elapsed >= 1000 / 60 - 0.1) {
      draw(elapsed * 0.06 * clock.current.speed)
      previous = now
    }
    if (!document.hidden && clock.current.speed) frame = requestAnimationFrame(tick)
  }
  function wake() {
    cancelAnimationFrame(frame)
    previous = performance.now()
    if (!document.hidden && clock.current.speed) frame = requestAnimationFrame(tick)
  }
  draw(0)
  clock.current.wake = wake
  document.addEventListener('visibilitychange', wake)
  wake()
  return () => {
    clock.current.wake = () => {}
    cancelAnimationFrame(frame)
    document.removeEventListener('visibilitychange', wake)
  }
}
