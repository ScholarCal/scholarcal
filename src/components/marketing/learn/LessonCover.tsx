import React from 'react'
import { Blocks, CalendarDays, Code, Compass, GraduationCap } from 'lucide-react'
import type { LessonPreview } from '@/lib/learn/types'

const drawn = {
  'what-is-scholarcal': { icon: CalendarDays, tone: 'from-[#1b2a6b] via-[#4457c9] to-[#f2a65a]' },
  'scholarcal-and-web3': { icon: Compass, tone: 'from-[#2a1250] via-[#7b3fb5] to-[#f08a8a]' },
  'scholarcal-for-students': { icon: GraduationCap, tone: 'from-[#0f3d3a] via-[#2f8f7a] to-[#f4cf6b]' },
  'scholarcal-for-developers': { icon: Code, tone: 'from-[#0b2545] via-[#1f6fa8] to-[#79d1c3]' },
} as const
const fallback = { icon: Blocks, tone: 'from-[#4a1530] via-[#b8456b] to-[#f7b267]' }

/** The lesson's illustration, or a drawn cover while it has none. Decorative: the title sits next to it. */
export function LessonCover({ lesson, priority = false, className = '' }: {
  lesson: Pick<LessonPreview, 'slug' | 'image'>
  priority?: boolean
  className?: string
}) {
  if (lesson.image) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- already sized and compressed for these two layouts
      <img src={lesson.image} alt="" width={1280} height={720} loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : undefined} className={`aspect-video w-full object-cover ${className}`} />
    )
  }
  const { icon: Icon, tone } = Object.hasOwn(drawn, lesson.slug) ? drawn[lesson.slug as keyof typeof drawn] : fallback
  return (
    <div aria-hidden="true" className={`relative grid aspect-video w-full place-items-center overflow-hidden bg-gradient-to-br ${tone} ${className}`}>
      <span className="absolute -right-[8%] -top-[30%] aspect-square w-1/2 rounded-full bg-white/15" />
      <span className="absolute -bottom-[45%] -left-[10%] aspect-square w-3/5 rounded-full bg-black/20" />
      <Icon className="relative size-1/4 text-white drop-shadow-lg" strokeWidth={1.25} />
    </div>
  )
}
