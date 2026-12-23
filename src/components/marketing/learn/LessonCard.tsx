import React from 'react'
import Link from 'next/link'
import type { LessonPreview } from '@/lib/learn/types'
import { LessonCover } from './LessonCover'

export function LessonCard({ lesson, heading: Heading = 'h2', priority }: {
  lesson: LessonPreview
  heading?: 'h2' | 'h3'
  priority?: boolean
}) {
  return (
    <article className="group relative flex flex-col overflow-hidden rounded-2xl border bg-card/80 shadow-sm transition-shadow focus-within:ring-2 focus-within:ring-[#4F8CFF] hover:shadow-md">
      <LessonCover lesson={lesson} priority={priority} />
      <div className="flex flex-1 flex-col p-5">
        <p className="text-xs font-medium text-muted-foreground">
          {lesson.kind === 'guide' ? 'Guide' : 'Article'} · {lesson.minutes} min read
        </p>
        <Heading className="mt-2 text-balance text-lg font-semibold leading-snug">
          <Link href={`/learn/${lesson.slug}`} className="outline-none after:absolute after:inset-0 group-hover:underline">{lesson.title}</Link>
        </Heading>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{lesson.description}</p>
      </div>
    </article>
  )
}
