import { describe, expect, it } from 'vitest'

import { detectYouTubeLink, summarizeButtonLabel } from './youtubeLink'

const ID = 'dQw4w9WgXcQ'
const LIST = 'PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG'

describe('detectYouTubeLink (MTG-020)', () => {
  it('TC-MTG-YTLINK-01: youtube.com/watch is a video, canonicalised', () => {
    expect(detectYouTubeLink(`https://www.youtube.com/watch?v=${ID}`)).toEqual({
      kind: 'video', videoId: ID, url: `https://www.youtube.com/watch?v=${ID}`,
    })
    expect(detectYouTubeLink(`https://youtube.com/watch?v=${ID}&t=42s`)?.kind).toBe('video')
    expect(detectYouTubeLink(`  youtube.com/watch?v=${ID}  `)?.kind).toBe('video')
  })

  it('TC-MTG-YTLINK-02: youtu.be and Shorts links become watch?v= (the server route only reads v=)', () => {
    expect(detectYouTubeLink(`https://youtu.be/${ID}?si=abc`)).toEqual({
      kind: 'video', videoId: ID, url: `https://www.youtube.com/watch?v=${ID}`,
    })
    expect(detectYouTubeLink(`https://www.youtube.com/shorts/${ID}`)?.url).toBe(`https://www.youtube.com/watch?v=${ID}`)
    expect(detectYouTubeLink(`https://www.youtube.com/live/${ID}`)?.kind).toBe('video')
  })

  it('TC-MTG-YTLINK-03: m.youtube.com is accepted', () => {
    expect(detectYouTubeLink(`https://m.youtube.com/watch?v=${ID}`)?.kind).toBe('video')
    expect(detectYouTubeLink(`https://m.youtube.com/playlist?list=${LIST}`)?.kind).toBe('playlist')
  })

  it('TC-MTG-YTLINK-04: playlist?list= and watch?v=&list= are playlists', () => {
    expect(detectYouTubeLink(`https://www.youtube.com/playlist?list=${LIST}`)).toEqual({
      kind: 'playlist', playlistId: LIST, url: `https://www.youtube.com/playlist?list=${LIST}`,
    })
    expect(detectYouTubeLink(`https://www.youtube.com/watch?v=${ID}&list=${LIST}&index=2`)?.kind).toBe('playlist')
    expect(detectYouTubeLink(`https://youtu.be/${ID}?list=${LIST}`)?.kind).toBe('playlist')
  })

  it('TC-MTG-YTLINK-05: rejects meeting links, look-alike hosts and malformed ids', () => {
    for (const input of [
      '',
      '   ',
      'https://meet.google.com/abc-defg-hij',
      'https://zoom.us/j/123456789',
      'https://teams.microsoft.com/l/meetup-join/xyz',
      `https://youtube.com.evil.example/watch?v=${ID}`,
      `https://notyoutube.com/watch?v=${ID}`,
      `https://evil.example/?u=https://www.youtube.com/watch?v=${ID}`,
      'https://www.youtube.com/',
      'https://www.youtube.com/watch',
      'https://www.youtube.com/watch?v=short',
      `https://www.youtube.com/channel/${ID}`,
      'https://www.youtube.com/playlist?list=',
      `javascript:alert(1)//youtube.com/watch?v=${ID}`,
      `ftp://www.youtube.com/watch?v=${ID}`,
      `https://user:pw@www.youtube.com/watch?v=${ID}`,
      `watch this https://www.youtube.com/watch?v=${ID}`,
    ]) {
      expect(detectYouTubeLink(input), input).toBeNull()
    }
    expect(detectYouTubeLink(undefined)).toBeNull()
    expect(detectYouTubeLink(null)).toBeNull()
  })

  it('TC-MTG-YTLINK-06: the primary button label follows the link kind', () => {
    expect(summarizeButtonLabel(detectYouTubeLink(`https://youtu.be/${ID}`)!)).toBe('Summarize video')
    expect(summarizeButtonLabel(detectYouTubeLink(`https://www.youtube.com/playlist?list=${LIST}`)!)).toBe('Summarize playlist')
  })
})
