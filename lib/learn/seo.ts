import type { Metadata } from 'next'
import type { Lesson, LessonPreview } from './types'
import { voiceScripts } from './voice'

/** Search metadata and structured data for Learn (LRN-003). */
export const LEARN_ORIGIN = 'https://scholarcal.com'
export const LEARN_PUBLISHED = '2026-12-22'
export const LEARN_TITLE = 'Learn: Web3, AI agents and study planning for students'
export const LEARN_DESCRIPTION =
  'Free articles and step-by-step guides for students and developers: plan around Canvas, connect an AI agent and understand Web3.'
const SOCIAL_IMAGE = '/images/brand/scholarcal-social-card.png?v=20260908a'

export function lessonUrl(slug: string) { return `${LEARN_ORIGIN}/learn/${slug}` }

export function learnMetadata(path: string, title: string, description: string, image: string | null, article = false): Metadata {
  const images = [image ?? SOCIAL_IMAGE]
  return {
    title: `${title} | ScholarCal`,
    description,
    alternates: { canonical: path },
    openGraph: {
      ...(article ? { type: 'article' as const, publishedTime: LEARN_PUBLISHED } : { type: 'website' as const }),
      title, description, url: LEARN_ORIGIN + path, siteName: 'ScholarCal', images,
    },
    twitter: { card: 'summary_large_image', title, description, images },
  }
}

const organization = {
  '@type': 'Organization', name: 'ScholarCal', url: `${LEARN_ORIGIN}/`,
  logo: { '@type': 'ImageObject', url: `${LEARN_ORIGIN}/icon.png` },
}

export function lessonJsonLd(lesson: Lesson, preview: LessonPreview) {
  const url = lessonUrl(lesson.slug)
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        headline: lesson.title,
        description: lesson.description,
        url,
        mainEntityOfPage: url,
        image: LEARN_ORIGIN + (preview.image ?? SOCIAL_IMAGE),
        datePublished: LEARN_PUBLISHED,
        dateModified: LEARN_PUBLISHED,
        author: organization,
        publisher: organization,
        ...(voiceScripts[lesson.slug] ? {
          audio: {
            '@type': 'AudioObject', name: `Summary of ${lesson.title}`, encodingFormat: 'audio/mpeg',
            contentUrl: `${LEARN_ORIGIN}/audio/learn/${lesson.slug}.mp3`, transcript: voiceScripts[lesson.slug],
          },
        } : {}),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Learn', item: `${LEARN_ORIGIN}/learn` },
          { '@type': 'ListItem', position: 2, name: lesson.title, item: url },
        ],
      },
    ],
  }
}
