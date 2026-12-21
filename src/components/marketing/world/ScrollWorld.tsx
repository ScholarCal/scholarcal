'use client'

import { useEffect, useRef } from 'react'
import Script from 'next/script'
import {
  WORLD_SECTIONS,
  WORLD_CONNECTORS,
  WORLD_CONNECTORS_MOBILE,
} from './worldConfig'

type WorldHandle = { destroy: () => void } | void

declare global {
  interface Window {
    mountScrollWorld?: (container: HTMLElement, config: unknown) => WorldHandle
  }
}

/**
 * Mounts the vanilla scroll-scrub engine (public/vendor/scroll-world/scrub-engine.js).
 * The engine builds its own DOM + CSS inside the container, so React only owns the
 * mount node. We guard against double-mount in StrictMode by clearing the container.
 */
export function ScrollWorld() {
  const ref = useRef<HTMLDivElement>(null)
  const mounted = useRef(false)
  const handle = useRef<WorldHandle>(undefined)

  function mount() {
    if (mounted.current) return
    const el = ref.current
    if (!el || typeof window.mountScrollWorld !== 'function') return
    el.innerHTML = ''
    mounted.current = true
    handle.current = window.mountScrollWorld(el, {
      // No brand and no nav: MarketingHeader already renders the real ScholarCal
      // logo and site nav above this. The engine's own brand mark is a generic
      // gradient tile, so leaving it on both duplicated the wordmark and showed a
      // logo that isn't ours. Its nav is a light-themed pill that overlapped the
      // header. The route dots on the right still give scene navigation.
      hint: 'scroll to fly in',
      nav: false,
      atmosphere: true,
      // Phones now get a real 9:16 chain, reframed from the 16:9 masters with a
      // slow pan (render/reframe-mobile.sh) rather than centre-cropped. The
      // mobile poster is the first frame of that same clip, so still and video
      // are the same picture and there is nothing to pop between — which is what
      // made this unusable before.
      mobileClips: true,
      // Scroll distance per scene, in viewport-heights. The engine's defaults
      // (1.3 / 0.9) made the whole world ~10.4vh of scrolling — roughly 11,000px
      // on a laptop — so each wheel tick moved the camera almost imperceptibly
      // and the world felt like scrolling was broken. At 0.85/0.55 the full
      // flight is ~6.5vh, which still reads as a slow cinematic move but
      // responds immediately to input.
      diveScroll: 0.85,
      connScroll: 0.55,
      // Seams are already frame-matched by the render pipeline, so the crossfade
      // only hides sub-pixel render drift — it is not bridging a content jump.
      crossfade: 0.1,
      sections: WORLD_SECTIONS,
      connectors: WORLD_CONNECTORS,
      connectorsMobile: WORLD_CONNECTORS_MOBILE,
    })
  }

  useEffect(() => {
    mount()

    // The engine's layers (sky, stage, copy, route dots) are all position:fixed
    // because it assumes it owns the whole page. Mounted above the setup rail,
    // they'd stay pinned over everything below — the last scene would sit on
    // screen forever and scrolling past the world would look frozen.
    // Toggle them off once the world's own scroll track is behind us.
    const el = ref.current
    if (!el) return

    let raf = 0
    const update = () => {
      raf = 0
      const r = el.getBoundingClientRect()
      // Done when the track's bottom passes the top of the viewport; not yet
      // started when its top is still below the fold (page loaded mid-scroll).
      const done = r.bottom <= 1
      const notYet = r.top >= window.innerHeight
      el.classList.toggle('sw-inactive', done || notYet)
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }

    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      // Tear the engine down on navigation away. Without this its rAF loop and
      // window listeners outlive the page and keep seeking detached videos.
      handle.current?.destroy()
      handle.current = undefined
      mounted.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <Script
        src="/vendor/scroll-world/scrub-engine.js"
        strategy="afterInteractive"
        onLoad={mount}
      />
      <div ref={ref} className="sw-root" />
    </>
  )
}
