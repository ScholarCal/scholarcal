'use client'

import React, { useEffect, useState } from 'react'
import { useSceneSpeed } from './HomeAppearance'

export interface HeroCopy {
  title: string
  subtitle: string
}

interface StreamingTextProps extends HeroCopy {
  alternate?: HeroCopy
  /** Characters per second for the title */
  titleSpeed?: number
  /** Characters per second for the subtitle */
  subtitleSpeed?: number
  /** Delay in ms before starting */
  startDelay?: number
  /** Delay in ms between title finishing and subtitle starting */
  pauseBetween?: number
  titleClassName?: string
  subtitleClassName?: string
}

type Frame = { copy: HeroCopy; length: number }

function initialFrame({ title, subtitle, alternate }: StreamingTextProps): Frame {
  // Show the first pair in full before hydration and whenever motion is paused.
  return { copy: { title, subtitle }, length: alternate ? title.length + subtitle.length : 0 }
}

export function streamHero(
  props: StreamingTextProps,
  paused: boolean,
  render: (frame: Frame) => void,
) {
  const { alternate, titleSpeed = 40, subtitleSpeed = 30, startDelay = 400, pauseBetween = 300 } = props
  const first = initialFrame(props)
  let timer: ReturnType<typeof setTimeout>

  function tick(copy: HeroCopy, length: number) {
    render({ copy, length })
    if (length === copy.title.length + copy.subtitle.length) {
      if (alternate && !paused) {
        const next = copy === first.copy ? alternate : first.copy
        timer = setTimeout(() => tick(next, 0), 6000)
      }
      return
    }

    const speed = length < copy.title.length ? titleSpeed : subtitleSpeed
    const delay = length === copy.title.length ? pauseBetween : length === 0 && !alternate ? startDelay : 0
    timer = setTimeout(() => tick(copy, length + 1), delay + 1000 / speed)
  }

  tick(first.copy, first.length)
  return () => clearTimeout(timer)
}

export function StreamingText(props: StreamingTextProps) {
  const {
    title, subtitle, alternate, titleSpeed, subtitleSpeed, startDelay, pauseBetween,
    titleClassName = '', subtitleClassName = '',
  } = props
  const paused = useSceneSpeed() === 0 && !!alternate
  const [{ copy, length }, setFrame] = useState(() => initialFrame(props))

  useEffect(() => streamHero(
    { title, subtitle, alternate, titleSpeed, subtitleSpeed, startDelay, pauseBetween },
    paused,
    setFrame,
  ), [title, subtitle, alternate, titleSpeed, subtitleSpeed, startDelay, pauseBetween, paused])

  const cursorOnTitle = length < copy.title.length
  const subtitleLength = Math.max(0, length - copy.title.length)

  function line(key: keyof HeroCopy, end: number, cursor: boolean) {
    const text = copy[key]
    const other = copy === alternate ? props[key] : alternate?.[key]
    // Stack both sizes so wrapping never moves the link or buttons during a loop.
    return (
      <span aria-hidden="true" className={alternate ? 'grid' : undefined}>
        {other && <span className="invisible col-start-1 row-start-1">{other}</span>}
        <span className={alternate ? 'col-start-1 row-start-1 self-end' : undefined}>
          {text.slice(0, end)}
          {cursor && (
            <span className={`h-[0.85em] bg-current ml-0.5 animate-[blink_0.8s_step-end_infinite] ${alternate ? 'absolute mt-[0.1em]' : 'inline-block align-middle'} ${key === 'title' ? 'w-[3px]' : 'w-[2px]'}`} />
          )}
          {alternate && end < text.length && <span className="invisible">{text.slice(end)}</span>}
        </span>
      </span>
    )
  }

  return (
    <>
      {/* The full title and subtitle are always in the HTML (sr-only) so crawlers,
          screen readers and Google's OAuth brand reviewer read the complete app
          name and purpose. The typewriter copy is decorative and aria-hidden;
          before this, the server-rendered <h1> was empty. */}
      <h1 className={titleClassName}>
        <span className="sr-only">{title}</span>
        {line('title', length, cursorOnTitle)}
      </h1>
      <p className={subtitleClassName}>
        <span className="sr-only">{subtitle}</span>
        {line('subtitle', subtitleLength, !cursorOnTitle && (!alternate || subtitleLength < copy.subtitle.length))}
      </p>
    </>
  )
}
