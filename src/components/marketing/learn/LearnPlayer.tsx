'use client'

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ChevronDown, GripHorizontal, Headphones, Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { clipAfter, formatTime, keepOnScreen, pauseOthers, readSpot, trackForPath, type Spot, type Track } from '@/lib/learn/playlist'
import { footerLift } from '@/lib/marketing/chatWidgetPosition'

const STORAGE_KEY = 'scholarcal.learn-player'
const STEP = 24
const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect
const round = 'grid shrink-0 place-items-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-40'

/** Bottom-left, clear of the "Ask me" launcher: beside it on wide screens, above it on phones. */
function homeSpot(open: boolean): Spot {
  if (window.innerWidth >= 640) return { left: 28, bottom: 28 }
  return { left: 16, bottom: open ? 88 : 20 }
}

function save(spot: Spot | null) {
  try {
    if (spot) localStorage.setItem(STORAGE_KEY, JSON.stringify(spot))
    else localStorage.removeItem(STORAGE_KEY)
  } catch { /* Private windows may refuse storage. The player still works. */ }
}

/** LRN-007: plays the lesson summaries as a playlist, in a panel the visitor can move. */
export function LearnPlayer({ tracks }: { tracks: Track[] }) {
  const pathname = usePathname()
  const audio = useRef<HTMLAudioElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)
  const grab = useRef<{ x: number; y: number; from: Spot } | null>(null)
  const [open, setOpen] = useState(false)
  // null until a clip is chosen, so the player offers the lesson on screen.
  const [chosen, setChosen] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [failed, setFailed] = useState(false)
  const [moved, setMoved] = useState<Spot | null>(null)
  const [spot, setSpot] = useState<Spot | null>(null)
  const [lift, setLift] = useState(0)

  const current = chosen ?? trackForPath(tracks, pathname)
  const track = tracks[current]

  const place = useCallback((wanted: Spot | null) => {
    const box = panel.current?.getBoundingClientRect()
    if (!box) return null
    const next = keepOnScreen(wanted ?? homeSpot(open), box, { width: window.innerWidth, height: window.innerHeight })
    setSpot(next)
    return next
  }, [open])

  useEffect(() => {
    try { setMoved(readSpot(localStorage.getItem(STORAGE_KEY))) } catch { /* Storage is blocked. */ }
  }, [])

  useBrowserLayoutEffect(() => {
    const refresh = () => {
      place(moved)
      const footer = document.querySelector<HTMLElement>('[data-marketing-footer]')
      setLift(footer ? footerLift(footer.getBoundingClientRect().top, window.innerHeight) : 0)
    }
    refresh()
    window.addEventListener('resize', refresh)
    window.addEventListener('scroll', refresh, { passive: true })
    return () => {
      window.removeEventListener('resize', refresh)
      window.removeEventListener('scroll', refresh)
    }
  }, [place, moved, pathname])

  // Only one recording plays at a time, including the one inside each lesson.
  useEffect(() => {
    const onPlay = (event: Event) => pauseOthers(event.target, document.querySelectorAll('audio'))
    document.addEventListener('play', onPlay, true)
    return () => document.removeEventListener('play', onPlay, true)
  }, [])

  useEffect(() => {
    if (open) {
      // Scroll the list itself. scrollIntoView would also move the page.
      const row = list.current?.children[current] as HTMLElement | undefined
      if (row && list.current) list.current.scrollTop = row.offsetTop - list.current.clientHeight / 2 + row.clientHeight / 2
    }
  }, [open, current])

  useEffect(() => {
    if (returnFocus.current) toggle.current?.focus()
    returnFocus.current = false
  }, [open])

  function show(next: boolean) {
    returnFocus.current = true
    setOpen(next)
  }

  function start(index: number) {
    const element = audio.current
    const next = tracks[index]
    if (!element || !next) return
    const src = `/audio/learn/${next.slug}.mp3`
    setFailed(false)
    if (element.getAttribute('src') !== src || element.error) {
      element.src = src
      setTime(0)
    }
    setChosen(index)
    element.play().catch((error: unknown) => {
      // Choosing another clip or pausing interrupts play() on purpose.
      if ((error as { name?: string } | null)?.name !== 'AbortError') setFailed(true)
    })
  }

  function playPause() {
    if (playing) audio.current?.pause()
    else start(current)
  }

  function moveTo(wanted: Spot) {
    const next = place(wanted)
    if (next) setMoved(next)
    return next
  }

  function onHandleKey(event: React.KeyboardEvent) {
    const by = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, STEP], ArrowDown: [0, -STEP] }[event.key]
    if (event.key === 'Home') {
      event.preventDefault()
      setMoved(null)
      save(null)
    } else if (by && spot) {
      event.preventDefault()
      save(moveTo({ left: spot.left + by[0], bottom: spot.bottom + by[1] }))
    }
  }

  function endDrag() {
    if (grab.current) save(moved)
    grab.current = null
  }

  if (!track) return null
  const minutes = Math.round(tracks.reduce((sum, item) => sum + item.seconds, 0) / 60)

  return (
    <div
      ref={panel}
      role="region"
      aria-label="Learn playlist"
      className={`fixed bottom-5 left-4 z-40 sm:bottom-7 sm:left-7 ${open ? 'w-[min(20rem,calc(100vw-2rem))]' : ''}`}
      style={spot ? { left: spot.left, bottom: spot.bottom, transform: !moved && !open && lift ? `translateY(-${lift}px)` : undefined } : undefined}
      onKeyDown={event => { if (event.key === 'Escape' && open) show(false) }}
    >
      <audio
        ref={audio}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
        onEnded={() => {
          const next = clipAfter(current, tracks.length)
          if (next !== null) start(next)
        }}
        onError={() => setFailed(true)}
      />
      {open ? (
        <div className="flex max-h-[calc(100dvh-7rem)] flex-col overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-2xl">
          <div className="flex items-center gap-1 border-b px-2 py-1.5">
            <button
              type="button"
              aria-label="Move the player. Drag it, or use the arrow keys. Home puts it back."
              className="flex h-10 flex-1 cursor-grab touch-none select-none items-center gap-2 rounded-lg px-2 text-left text-sm font-semibold active:cursor-grabbing"
              onKeyDown={onHandleKey}
              onPointerDown={event => {
                if (event.button !== 0 || !spot) return
                event.currentTarget.setPointerCapture(event.pointerId)
                grab.current = { x: event.clientX, y: event.clientY, from: spot }
              }}
              onPointerMove={event => {
                const from = grab.current
                if (from) moveTo({ left: from.from.left + event.clientX - from.x, bottom: from.from.bottom - event.clientY + from.y })
              }}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <GripHorizontal aria-hidden="true" className="size-4 text-muted-foreground" /> Listen to Learn
            </button>
            <button ref={toggle} type="button" aria-expanded aria-label="Minimize the player" onClick={() => show(false)} className={`${round} size-10 hover:bg-muted`}>
              <ChevronDown aria-hidden="true" className="size-5" />
            </button>
          </div>
          <div className="px-4 py-3">
            <Link href={`/learn/${track.slug}`} className="line-clamp-2 text-sm font-semibold leading-5 hover:underline">{track.title}</Link>
            <div className="mt-2 flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
              <span>{formatTime(time)}</span>
              <input
                type="range" min={0} max={track.seconds} step={1} value={Math.min(time, track.seconds)}
                disabled={chosen === null}
                aria-label="Position in the clip" aria-valuetext={`${formatTime(time)} of ${formatTime(track.seconds)}`}
                onChange={event => {
                  const at = Number(event.target.value)
                  if (audio.current) audio.current.currentTime = at
                  setTime(at)
                }}
                className="h-6 min-w-0 flex-1 cursor-pointer accent-[hsl(var(--primary))] disabled:cursor-default"
              />
              <span>{formatTime(track.seconds)}</span>
            </div>
            <div className="mt-1 flex items-center justify-center gap-3">
              <button type="button" aria-label="Previous lesson" disabled={current === 0} onClick={() => start(current - 1)} className={`${round} size-11 hover:bg-muted`}><SkipBack aria-hidden="true" className="size-5" /></button>
              <button type="button" aria-label={playing ? 'Pause' : 'Play'} onClick={playPause} className={`${round} size-12 bg-primary text-primary-foreground hover:opacity-90`}>
                {playing ? <Pause aria-hidden="true" className="size-5" /> : <Play aria-hidden="true" className="size-5" />}
              </button>
              <button type="button" aria-label="Next lesson" disabled={current === tracks.length - 1} onClick={() => start(current + 1)} className={`${round} size-11 hover:bg-muted`}><SkipForward aria-hidden="true" className="size-5" /></button>
            </div>
            <p role="status" className="text-center text-xs text-muted-foreground">{failed ? 'That clip didn’t load. Press play to try again.' : ''}</p>
          </div>
          <ol ref={list} aria-label="Playlist" className="relative max-h-56 min-h-0 overflow-y-auto border-t p-1.5">
            {tracks.map((item, index) => (
              <li key={item.slug}>
                <button
                  type="button"
                  aria-current={index === current ? 'true' : undefined}
                  onClick={() => index === current ? playPause() : start(index)}
                  className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm leading-5 hover:bg-muted ${index === current ? 'bg-muted font-semibold' : ''}`}
                >
                  <span aria-hidden="true" className="w-5 shrink-0 text-center text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                  <span className="min-w-0 flex-1">{item.title}</span>
                  <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">{formatTime(item.seconds)}</span>
                </button>
              </li>
            ))}
          </ol>
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">{tracks.length} lessons · {minutes} min · AI-generated voice and music</p>
        </div>
      ) : (
        <div className="flex items-center gap-1 rounded-full border bg-card p-1 text-card-foreground shadow-xl">
          <button type="button" aria-label={playing ? `Pause ${track.title}` : `Play ${track.title}`} onClick={playPause} className={`${round} size-11 bg-primary text-primary-foreground hover:opacity-90`}>
            {playing ? <Pause aria-hidden="true" className="size-5" /> : <Play aria-hidden="true" className="size-5" />}
          </button>
          <button ref={toggle} type="button" aria-expanded={false} onClick={() => show(true)} className="flex h-11 items-center gap-2 rounded-full px-3 text-sm font-semibold hover:bg-muted">
            <Headphones aria-hidden="true" className="size-4" /> Playlist
          </button>
        </div>
      )}
    </div>
  )
}
