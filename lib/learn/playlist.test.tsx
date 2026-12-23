import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import LearnLayout from '../../app/(marketing)/learn/layout'
import { learnTracks } from './clips'
import { previews } from './library'
import { clipAfter, formatTime, keepOnScreen, pauseOthers, readSpot, trackForPath } from './playlist'

vi.mock('next/navigation', () => ({ usePathname: () => '/learn/what-is-blockchain' }))

const view = { width: 390, height: 800 }
const player = { width: 320, height: 500 }

describe('LRN-007: playlist rules', () => {
  it('lists every lesson in the order of the Learn page, with a length', () => {
    const tracks = learnTracks()
    expect(tracks.map(({ slug }) => slug)).toEqual(previews.map(({ slug }) => slug))
    expect(tracks.every(({ seconds }) => seconds > 5)).toBe(true)
  })

  it('keeps the player on screen in every direction', () => {
    expect(keepOnScreen({ left: -90, bottom: -90 }, player, view)).toEqual({ left: 8, bottom: 8 })
    expect(keepOnScreen({ left: 900, bottom: 900 }, player, view)).toEqual({ left: 62, bottom: 292 })
    expect(keepOnScreen({ left: 40, bottom: 60 }, player, view)).toEqual({ left: 40, bottom: 60 })
    expect(keepOnScreen({ left: 40, bottom: 60 }, player, { width: 200, height: 200 })).toEqual({ left: 8, bottom: 8 })
  })

  it('ignores a damaged saved place', () => {
    expect(readSpot('{"left":12,"bottom":30}')).toEqual({ left: 12, bottom: 30 })
    for (const bad of [null, '', 'null', '{', '{"left":"1","bottom":2}', '[]', '7']) expect(readSpot(bad)).toBeNull()
  })

  it('formats times and starts from the lesson on screen', () => {
    expect([0, 9.9, 65, NaN].map(formatTime)).toEqual(['0:00', '0:09', '1:05', '0:00'])
    const tracks = learnTracks()
    expect(trackForPath(tracks, `/learn/${tracks[3].slug}`)).toBe(3)
    expect(trackForPath(tracks, '/learn')).toBe(0)
  })

  it('goes to the next clip and stops after the last', () => {
    expect([0, 1, 2].map(current => clipAfter(current, 3))).toEqual([1, 2, null])
  })

  it('pauses every recording except the one that started', () => {
    const [player, lesson] = [{ pause: vi.fn() }, { pause: vi.fn() }]
    pauseOthers(player, [player, lesson])
    expect(player.pause).not.toHaveBeenCalled()
    expect(lesson.pause).toHaveBeenCalledOnce()
  })

  it('sits on every Learn page, offers the open lesson, and has nothing to download yet', () => {
    const html = renderToStaticMarkup(<LearnLayout><p>Lesson text</p></LearnLayout>)
    const title = previews.find(({ slug }) => slug === 'what-is-blockchain')!.title
    expect(html).toContain('Lesson text')
    expect(html).toContain('aria-label="Learn playlist"')
    expect(html).toContain(`Play ${title}`)
    expect(html).toContain('<audio preload="none"></audio>')
    expect(html).not.toMatch(/autoplay|\.mp3/i)
  })
})
