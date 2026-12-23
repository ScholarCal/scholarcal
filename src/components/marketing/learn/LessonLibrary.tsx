'use client'

import React, { useState } from 'react'
import { Search } from 'lucide-react'
import { filterLessons, type Format } from '@/lib/learn/filter'
import type { LessonPreview } from '@/lib/learn/types'
import { LessonCard } from './LessonCard'

const formats: { value: Format, label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'article', label: 'Articles' }, { value: 'guide', label: 'Guides' },
]

export function LessonLibrary({ lessons }: { lessons: LessonPreview[] }) {
  const [format, setFormat] = useState<Format>('all')
  const [query, setQuery] = useState('')
  const shown = filterLessons(lessons, format, query)
  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div role="group" aria-label="Filter by format" className="flex gap-2">
          {formats.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={format === value} onClick={() => setFormat(value)}
              className="min-h-10 rounded-full border px-4 text-sm font-medium outline-none transition-colors hover:border-[#4F8CFF] focus-visible:ring-2 focus-visible:ring-[#4F8CFF] aria-pressed:border-blue-700 aria-pressed:bg-blue-700 aria-pressed:text-white">
              {label}
            </button>
          ))}
        </div>
        <label className="relative block sm:w-72">
          <span className="sr-only">Search articles and guides</span>
          <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search"
            className="h-10 w-full rounded-full border bg-card/80 pl-9 pr-4 text-base outline-none focus-visible:ring-2 focus-visible:ring-[#4F8CFF] sm:text-sm" />
        </label>
      </div>
      <p role="status" className="sr-only">{shown.length} {shown.length === 1 ? 'result' : 'results'}</p>
      {shown.length ? (
        <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((lesson, i) => <LessonCard key={lesson.slug} lesson={lesson} priority={i < 3} />)}
        </div>
      ) : (
        <p className="mt-10 text-muted-foreground">Nothing matches that search. Try a shorter word, or choose All.</p>
      )}
    </>
  )
}
