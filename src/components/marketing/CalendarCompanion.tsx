'use client'

import React, { useEffect, useId, useState } from 'react'
import art from '../../../companion/robot-art.json'
import '../../../companion/robot-parts.css'

import { chooseRobotPart, defaults, keys, parts, readRobotPreview } from './robotPreview'

const storageKey = 'scholarcal.robot-preview'

export function CalendarCompanion({
  compact = false,
  bubble = 'Your 2 PM with Golden starts in 10 min. Last time you agreed to send the draft.',
}: { bubble?: string; compact?: boolean }) {
  const [selection, setSelection] = useState(defaults)
  const gradient = 'companion-metal-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  // Only trusted, bundled SVG goes into the markup. The selections set data attributes.
  const artwork = art.finish.replace('id="metal"', `id="${gradient}"`) +
    '<g stroke="#24353c" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">' +
    art.chassis.replaceAll('url(#metal)', `url(#${gradient})`) +
    art.visorAndAccessories + art.expressions + art.indicator + '</g>'

  useEffect(() => {
    try {
      setSelection(readRobotPreview(localStorage.getItem(storageKey)))
    } catch { /* The preview still works when browser storage is unavailable. */ }
  }, [])

  function choose(key: keyof typeof parts, value: string) {
    const next = chooseRobotPart(selection, key, value)
    setSelection(next)
    try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch {}
  }

  if (compact) return (
    <svg viewBox="0 0 156 136" className="sc-robot h-10 w-12" aria-hidden="true"
      data-shell={selection.shell} data-head={selection.head} data-accessory={selection.accessory}
      data-face={selection.face} dangerouslySetInnerHTML={{ __html: artwork }} />
  )

  return (
    <figure className="companion-hero relative flex flex-col items-end" aria-label="The ScholarCal calendar companion">
      <figcaption className="companion-hero-bubble mb-3 mr-6 max-w-[14rem] rounded-2xl rounded-br-sm border border-white/15 bg-white/95 px-4 py-3 text-left text-sm leading-snug text-[#213637] shadow-xl sm:mr-8">
        {bubble}
      </figcaption>
      <svg
        viewBox="0 0 156 136"
        role="img"
        aria-label="ScholarCal calendar companion robot"
        data-shell={selection.shell}
        data-head={selection.head}
        data-accessory={selection.accessory}
        data-face={selection.face}
        className="sc-robot companion-hero-robot w-full drop-shadow-[0_12px_24px_rgba(79,140,255,0.35)]"
        dangerouslySetInnerHTML={{ __html: artwork }}
      />
      <details className="relative z-30 mr-2 text-left text-xs">
        <summary className="cursor-pointer rounded-full border border-white/20 bg-[#211a30] px-3 py-1.5 text-white">
          Customize robot
        </summary>
        <div className="absolute right-0 bottom-full mb-2 grid w-44 gap-2 rounded-xl border border-white/20 bg-[#211a30] p-3 text-white shadow-xl">
          {keys.map(key => <label key={key} className="grid gap-1">
            {parts[key].label}
            <select className="w-full rounded-md border border-white/20 bg-[#2e243f] px-2 py-1"
              value={selection[key]} onChange={event => choose(key, event.currentTarget.value)}>
              {parts[key].choices.map(choice => <option key={choice}>{choice}</option>)}
            </select>
          </label>)}
        </div>
      </details>
      <style>{`
        .companion-hero-robot { animation: companion-float 4s ease-in-out infinite; }
        .companion-hero-bubble { animation: companion-pop 600ms 900ms both cubic-bezier(.2,.9,.3,1.3); }
        .companion-hero-robot .eyes { animation: companion-blink 5s infinite; transform-box: fill-box; transform-origin: center; }
        @keyframes companion-float { 0%, 100% { transform: translateY(0) } 50% { transform: translateY(-8px) } }
        @keyframes companion-pop { from { opacity: 0; transform: translateY(8px) scale(.96) } to { opacity: 1; transform: none } }
        @keyframes companion-blink { 0%, 94%, 100% { transform: scaleY(1) } 96% { transform: scaleY(.1) } }
        @media (prefers-reduced-motion: reduce) {
          .companion-hero-robot, .companion-hero-bubble, .companion-hero-robot .eyes { animation: none; }
        }
      `}</style>
    </figure>
  )
}
