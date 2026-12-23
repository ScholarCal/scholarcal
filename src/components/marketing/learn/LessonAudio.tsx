'use client'

import React from 'react'
import { Headphones } from 'lucide-react'

/** LRN-004: plays only when the visitor presses play, and nothing is downloaded before that. */
export function LessonAudio({ slug, title, script, seconds }: { slug: string, title: string, script: string, seconds: number }) {
  return (
    <section aria-label="Listen to the summary" className="mt-8 rounded-2xl border bg-card/80 p-4 sm:p-5">
      <p className="flex items-center gap-2 text-sm font-semibold"><Headphones aria-hidden="true" className="size-4" /> Listen to the summary <span className="font-normal text-muted-foreground">· {seconds} seconds</span></p>
      <audio controls preload="none" src={`/audio/learn/${slug}.mp3`} aria-label={`Summary of ${title}`} className="mt-3 w-full" />
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">Read the transcript</summary>
        <div className="mt-3 space-y-3 leading-6 text-muted-foreground">
          {script.split('\n\n').map(line => <p key={line}>{line}</p>)}
          <p className="text-xs">The voice and music are AI-generated.</p>
        </div>
      </details>
    </section>
  )
}
