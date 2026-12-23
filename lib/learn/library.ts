import { articles } from './articles'
import { guides } from './guides'
import { scholarcalArticles } from './scholarcalArticles'
import { studyGuides } from './studyGuides'
import type { Lesson, LessonPreview } from './types'

// A path for someone new: the product, then studying, then agents, then Web3. Each lesson builds on the ones
// before it. New lessons also appear, at the end, without a placement.
const placements = [
  'what-is-scholarcal',
  'scholarcal-for-students', 'canvas-study-plan', 'syllabus-to-calendar', 'student-tools',
  'set-up-your-agent', 'agent-harnesses', 'message-your-agent', 'agent-to-agent', 'scholarcal-for-developers',
  'what-is-web3', 'what-is-blockchain', 'how-blockchains-work', 'digital-ownership', 'scholarcal-and-web3',
  'web3-for-students', 'build-with-us',
]
// Lessons still waiting for artwork. Remove a slug once its image is in public/images/learn.
const withoutArtwork = new Set<string>()
const rank = (lesson: Lesson) => {
  const index = placements.indexOf(lesson.slug)
  return index < 0 ? placements.length : index
}
export const lessons = [...scholarcalArticles, ...articles, ...guides, ...studyGuides].sort((a, b) => rank(a) - rank(b))

// Only send the card data to the client. The reader renders Markdown on the server.
export const previews: LessonPreview[] = lessons.map(({ slug, kind, title, description, intro, sections }) => {
  const copy = [intro, ...sections.map(s => [s.title, s.body, s.prompt].join(' '))].join(' ')
  return {
    slug, kind, title, description,
    image: withoutArtwork.has(slug) ? null : `/images/learn/${slug}.webp`,
    minutes: Math.ceil(copy.trim().split(/\s+/).length / 200),
    keywords: [slug.replaceAll('-', ' '), ...sections.map(s => s.title), ...copy.match(/\b[A-Z]{2,}\b/g) ?? []].join(' '),
  }
})
