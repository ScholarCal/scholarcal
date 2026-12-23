import React from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GuideExample } from '@/components/marketing/learn/GuideExample'
import { LessonAudio } from '@/components/marketing/learn/LessonAudio'
import { LessonCover } from '@/components/marketing/learn/LessonCover'
import { LessonPrompt } from '@/components/marketing/learn/LessonPrompt'
import { LessonShot } from '@/components/marketing/learn/LessonShot'
import { renderBlogMarkdown } from '@/lib/blog/markdown'
import { clipSeconds } from '@/lib/learn/clips'
import { lessons, previews } from '@/lib/learn/library'
import { learnMetadata, lessonJsonLd } from '@/lib/learn/seo'
import { voiceScripts } from '@/lib/learn/voice'
import { ARTICLE_PROSE } from '@/lib/marketing/articleProse'
import { JsonLd } from '@/lib/marketing/storefront'

type Props = { params: Promise<{ slug: string }> }

export const dynamicParams = false
export function generateStaticParams() { return lessons.map(({ slug }) => ({ slug })) }

const find = (slug: string) => {
  const lesson = lessons.find(item => item.slug === slug)
  return lesson && { lesson, preview: previews.find(item => item.slug === slug)! }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = find((await params).slug)
  if (!found) return { title: 'Lesson not found | ScholarCal', robots: { index: false } }
  const { lesson, preview } = found
  return learnMetadata(`/learn/${lesson.slug}`, lesson.title, lesson.description, preview.image, true)
}

function Markdown({ text, className = '' }: { text: string, className?: string }) {
  // renderBlogMarkdown escapes raw HTML and drops unsafe links (BLG-004).
  return <div className={`${ARTICLE_PROSE} ${className}`} dangerouslySetInnerHTML={{ __html: renderBlogMarkdown(text) }} />
}

export default async function LessonPage({ params }: Props) {
  const found = find((await params).slug)
  if (!found) notFound()
  const { lesson, preview } = found
  const script = voiceScripts[lesson.slug]
  return (
    <article className="container max-w-3xl px-4 bg-[color-mix(in_srgb,var(--marketing-canvas)_90%,transparent)] py-12 md:my-10 md:rounded-3xl md:px-10 md:py-12">
      <JsonLd data={lessonJsonLd(lesson, preview)} />
      <Link href="/learn" className="text-sm text-muted-foreground hover:text-foreground">← Learn</Link>
      <h1 className="mt-6 text-balance text-3xl font-bold tracking-tight sm:text-4xl">{lesson.title}</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        {lesson.kind === 'guide' ? 'Guide' : 'Article'} · {preview.minutes} min read · ScholarCal
      </p>
      <LessonCover lesson={preview} priority className="mt-8 rounded-2xl" />
      {script ? <LessonAudio slug={lesson.slug} title={lesson.title} script={script} seconds={clipSeconds(lesson.slug)} /> : null}
      <Markdown text={lesson.intro} className="mt-8 text-lg" />
      {lesson.kind === 'guide' ? <GuideExample slug={lesson.slug} /> : null}
      {lesson.sections.map((section, i) => (
        <section key={section.title} className="mt-10">
          <h2 className="mb-4 text-2xl font-semibold">{lesson.kind === 'guide' ? `${i + 1}. ` : ''}{section.title}</h2>
          <Markdown text={section.body} />
          {section.shot ? <LessonShot shot={section.shot} /> : null}
          {section.prompt ? <LessonPrompt text={section.prompt} /> : null}
        </section>
      ))}
      <nav aria-labelledby="next-steps" className="mt-14 border-t pt-8">
        <h2 id="next-steps" className="text-lg font-semibold">Keep going</h2>
        <ul className="mt-4 space-y-3">
          {lesson.links.map(({ label, href }) => (
            <li key={href}><Link href={href} className="text-primary underline underline-offset-4">{label}</Link></li>
          ))}
        </ul>
      </nav>
    </article>
  )
}
