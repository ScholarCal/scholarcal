import React from 'react'
import { LearnPlayer } from '@/components/marketing/learn/LearnPlayer'
import { learnTracks } from '@/lib/learn/clips'

/** The player lives here, not in a page, so it keeps playing between lessons (LRN-007). */
export default function LearnLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <LearnPlayer tracks={learnTracks()} />
    </>
  )
}
