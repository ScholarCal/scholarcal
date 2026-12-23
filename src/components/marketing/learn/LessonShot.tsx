import React from 'react'
import type { LessonShot as Shot } from '@/lib/learn/types'

/** A screen from the app beside the step that uses it. Tall screens stay narrow so the text stays readable. */
export function LessonShot({ shot }: { shot: Shot }) {
  return (
    <figure className="my-7">
      {/* eslint-disable-next-line @next/next/no-img-element -- already sized and compressed for this column */}
      <img src={shot.src} alt={shot.alt} width={shot.width} height={shot.height} loading="lazy"
        className={`mx-auto h-auto w-full rounded-xl border border-slate-200 shadow-sm dark:border-slate-700 ${shot.height > shot.width ? 'max-w-sm' : ''}`} />
      <figcaption className="mt-3 text-center text-sm text-muted-foreground">{shot.caption}</figcaption>
    </figure>
  )
}
