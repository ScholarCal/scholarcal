import { describe, expect, it } from 'vitest'
import { ContentWordOverlap, DEFAULT_DIGEST_LIMITS, LectureNotesDigester, type TextSimilarity } from './lectureNotesDigest'

const item = (text: string, transcript_ms: number | null = null) => ({ text, transcript_ms })

describe('MTG-029 compact live notes', () => {
  it('TC-MTG-LN-16: wordings of the same point group; different points sharing one word do not', () => {
    const same = new ContentWordOverlap()
    expect(same.same('ScholarCal as a unified calendar', 'ScholarCal: unified calendar integrating Google, Outlook, and Canvas')).toBe(true)
    expect(same.same('RAM manager browser extension that unloads tabs', 'Browser extension for managing RAM by unloading or closing tabs')).toBe(true)
    expect(same.same('Privacy and security', 'Privacy-aware organizational scheduling using agents')).toBe(false)
    expect(same.same('What are the organization’s biggest problems?', 'What are the organization’s biggest operational problems?')).toBe(true)
    expect(same.same('What is a K-map?', 'What is a truth table?')).toBe(false)
  })

  it('TC-MTG-LN-17: the most-repeated points come first, only a few show, and nothing is dropped', () => {
    // Regression (2026-12-02): one 25-minute meeting showed 113 key topics,
    // 71 questions and 40 insights.
    const topics = [
      item('ScholarCal as a unified calendar interface', 0),
      item('Building websites and apps'),
      item('Retrieval-augmented generation (RAG) for stored meeting records', 180_000),
      ...Array.from({ length: 12 }, (_, index) => item(`ScholarCal unified calendar connecting Google, Outlook and Canvas, version ${index}`)),
      ...Array.from({ length: 4 }, (_, index) => item(`Retrieval-augmented generation (RAG) finding meeting records ${index}`)),
      ...Array.from({ length: 20 }, (_, index) => item(`zeta${index}x omega${index}y`)),
    ]
    const questions = Array.from({ length: 30 }, (_, index) => item(`Question about subject${index} detail${index}?`))
    const insights = Array.from({ length: 12 }, (_, index) => item(`Insight on matter${index} point${index}`))

    const digest = new LectureNotesDigester().digest({ topics, questions: questions.map((q) => ({ ...q, answer: null })), insights })

    expect(digest.topics.shown).toHaveLength(DEFAULT_DIGEST_LIMITS.topics)
    expect(digest.topics.shown[0].text).toBe('ScholarCal as a unified calendar interface')
    expect(digest.topics.shown[1].text).toBe('Retrieval-augmented generation (RAG) for stored meeting records')
    // 13 ScholarCal wordings and 5 RAG wordings collapse to one each.
    expect(digest.topics.shown.length + digest.topics.more.length).toBe(topics.length - 12 - 4)
    expect(digest.questions.shown).toHaveLength(DEFAULT_DIGEST_LIMITS.questions)
    expect(digest.questions.shown.length + digest.questions.more.length).toBe(30)
    expect(digest.insights.shown).toHaveLength(DEFAULT_DIGEST_LIMITS.insights)
    expect(digest.insights.shown.length + digest.insights.more.length).toBe(12)
  })

  it('TC-MTG-LN-18: a grouped question keeps an answer given to any of its wordings, without changing the input', () => {
    const questions = [
      { text: 'What are the biggest problems JCLO staff face?', answer: null, transcript_ms: 0 },
      { text: 'What are the biggest problems JCLO staff currently face?', answer: 'Reporting and field visits.', transcript_ms: 60_000 },
    ]
    const digest = new LectureNotesDigester().digest({ questions, topics: [], insights: [] })
    expect(digest.questions.shown).toEqual([{ text: 'What are the biggest problems JCLO staff face?', answer: 'Reporting and field visits.', transcript_ms: 0 }])
    expect(questions[0].answer).toBeNull()
  })

  it('TC-MTG-LN-19: the grouping rule and the limits are injected', () => {
    const never: TextSimilarity = { same: () => false }
    const digest = new LectureNotesDigester(never, { questions: 1, topics: 2, insights: 0 }).digest({
      questions: [{ text: 'a b c', answer: null, transcript_ms: null }, { text: 'a b c', answer: null, transcript_ms: null }],
      topics: [item('x y'), item('x y'), item('x y')],
      insights: [item('only one')],
    })
    expect(digest.questions.shown).toHaveLength(1)
    expect(digest.questions.more).toHaveLength(1)
    expect(digest.topics.shown).toHaveLength(2)
    expect(digest.topics.more).toHaveLength(1)
    expect(digest.insights.shown).toHaveLength(0)
    expect(digest.insights.more).toHaveLength(1)
  })
})
