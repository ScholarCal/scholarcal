import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MeetingsView, type MeetingViewData } from './meetings/MeetingsView'

function baseMeeting(status: MeetingViewData['status']): MeetingViewData {
  return {
    id: 'm1',
    title: 'Roadmap sync',
    status,
    started_at: '2026-03-02T12:00:00.000Z',
    summary: { summary_markdown: 'Discussed roadmap milestones' },
    recommendations: [{ id: 1, text: 'Ask design for mockups', item_type: 'next_actions' }],
    action_items: [{ id: 'a1', task: 'Draft launch checklist', status: 'open' }],
  }
}

describe('MeetingsView rendering', () => {
  it('TC-MTG-UI-01: renders live status badges', () => {
    for (const status of ['recording', 'processing', 'completed', 'failed'] as const) {
      const html = renderToStaticMarkup(<MeetingsView meetings={[baseMeeting(status)]} selectedMeetingId="m1" onSelectMeeting={() => {}} meetingsEnabled />)
      expect(html.toLowerCase()).toContain(status)
    }
  })

  it('TC-MTG-UI-02: renders summary/recommendations/action-items sections when selected meeting has data', () => {
    const html = renderToStaticMarkup(<MeetingsView meetings={[baseMeeting('completed')]} selectedMeetingId="m1" onSelectMeeting={() => {}} meetingsEnabled />)

    expect(html).toContain('Summary')
    expect(html).toContain('Recommendations')
    expect(html).toContain('Action Items')
    expect(html).toContain('Discussed roadmap milestones')
    expect(html).toContain('Ask design for mockups')
    expect(html).toContain('Draft launch checklist')
  })

  it('TC-MTG-UI-03: keeps record CTA available when feature flag disabled', () => {
    const html = renderToStaticMarkup(<MeetingsView meetings={[]} selectedMeetingId={null} onSelectMeeting={() => {}} meetingsEnabled={false} />)
    expect(html).toContain('Start Recording')
    expect(html).toContain('disabled')
  })

  it('TC-MTG-UI-04: renders in-app follow-up recipient controls instead of prompt-based flow', () => {
    const html = renderToStaticMarkup(<MeetingsView meetings={[baseMeeting('completed')]} selectedMeetingId="m1" onSelectMeeting={() => {}} meetingsEnabled />)
    expect(html).toContain('Follow-up recipients')
    expect(html).toContain('name="followUpRecipients"')
  })

  it('TC-MTG-UI-05: labels a user-imported lecture note without presenting it as an AI summary', () => {
    const lectureNote: MeetingViewData = {
      ...baseMeeting('completed'),
      title: 'Lecture 4',
      metadata: {
        kind: 'lecture_note',
        content_origin: 'user_import',
        import_provider: 'bettercampus',
        course_name: 'Biology 101',
      },
    }

    const html = renderToStaticMarkup(<MeetingsView meetings={[lectureNote]} selectedMeetingId="m1" onSelectMeeting={() => {}} meetingsEnabled />)

    expect(html).toContain('Lecture notes')
    expect(html).toContain('Biology 101')
    expect(html).not.toContain('>Summary<')
  })

  it('TC-MTG-LN-13: shows saved lecture notes (questions with answers, key topics, insights) and nothing when there are none', () => {
    const withNotes: MeetingViewData = {
      ...baseMeeting('completed'),
      lecture_notes: {
        questions: [{ text: 'What is a K-map?', answer: 'A grid for simplifying.', transcript_ms: 65_000 }],
        topics: [{ text: 'Boolean algebra', transcript_ms: 1_000 }],
        insights: [{ text: 'Adjacent cells differ by one bit', transcript_ms: null }],
      },
    }
    const html = renderToStaticMarkup(<MeetingsView meetings={[withNotes]} selectedMeetingId="m1" onSelectMeeting={() => {}} meetingsEnabled />)
    expect(html).toContain('Lecture notes')
    expect(html).toContain('What is a K-map?')
    expect(html).toContain('A grid for simplifying.')
    expect(html).toContain('1:05')
    expect(html).toContain('Key topics')
    expect(html).toContain('Boolean algebra')
    expect(html).toContain('Insights')
    expect(html).toContain('Adjacent cells differ by one bit')
    const plain = renderToStaticMarkup(<MeetingsView meetings={[baseMeeting('completed')]} selectedMeetingId="m1" onSelectMeeting={() => {}} meetingsEnabled />)
    expect(plain).not.toContain('Key topics')
  })

  it('TC-MTG-LN-20: a long meeting shows a few of each kind and folds the rest behind "Show N more"', () => {
    const many = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({ text: `${prefix} unique${index} words${index}`, transcript_ms: null }))
    const withMany: MeetingViewData = {
      ...baseMeeting('completed'),
      lecture_notes: {
        questions: many('Question', 12).map((question) => ({ ...question, answer: null })),
        topics: many('Topic', 20),
        insights: many('Insight', 9),
      },
    }
    const html = renderToStaticMarkup(<MeetingsView meetings={[withMany]} selectedMeetingId="m1" onSelectMeeting={() => {}} meetingsEnabled />)
    expect(html).toContain('Show 7 more questions')
    expect(html).toContain('Show 12 more topics')
    expect(html).toContain('Show 4 more insights')
    // Nothing is lost: the folded items are still on the page.
    expect(html).toContain('Topic unique19 words19')
  })
})
