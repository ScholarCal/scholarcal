import React from 'react'
import Link from 'next/link'
import { LessonLibrary } from '@/components/marketing/learn/LessonLibrary'
import { previews } from '@/lib/learn/library'
import { LEARN_DESCRIPTION, LEARN_TITLE, learnMetadata } from '@/lib/learn/seo'

export const metadata = learnMetadata('/learn', LEARN_TITLE, LEARN_DESCRIPTION, null)

export default function LearnPage() {
  return (
    <div className="container max-w-6xl px-4 py-14 md:px-6 md:py-20">
      <header className="mb-10 max-w-2xl">
        <h1 className="text-balance text-4xl font-bold tracking-tight sm:text-5xl">Learn with ScholarCal</h1>
        <p className="mt-4 text-lg leading-8 text-muted-foreground">
          Plan your semester, put an AI agent to work and find out what Web3 means for you. Every article and guide is free to read.
        </p>
        <p className="mt-3 text-sm text-muted-foreground">
          Looking for news? <Link href="/blog" className="font-medium text-primary underline underline-offset-4">Read the blog</Link>
        </p>
      </header>
      <LessonLibrary lessons={previews} />
    </div>
  )
}
