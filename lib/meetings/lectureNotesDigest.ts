/**
 * MTG-029: a compact view of a meeting's live notes.
 *
 * Live insights are asked for every few minutes while recording, and each
 * answer rephrases what came before. A 25-minute advising meeting saved 113
 * key topics, 71 questions and 40 insights — "ScholarCal as a unified calendar"
 * alone in a dozen wordings — and the meeting view listed every one.
 *
 * Nothing is deleted. The stored rows and the knowledge index keep every
 * wording; this only decides what the meeting view shows up front:
 * 1. wordings that say the same thing are grouped (`TextSimilarity`);
 * 2. groups are ranked by how often the point came up, then by when;
 * 3. the top few of each kind are shown, the rest fold behind "Show more".
 */

import type { LectureNotes } from './lectureNotes'

/** Decides whether two short texts say the same thing. */
export interface TextSimilarity {
  same(left: string, right: string): boolean
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'for', 'with', 'by', 'at', 'from', 'as', 'into', 'about',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did', 'can', 'could', 'would', 'should', 'will', 'may', 'might',
  'what', 'which', 'who', 'whom', 'how', 'why', 'when', 'where', 'that', 'this', 'these', 'those', 'it', 'its', 'their', 'them', 'they',
  'such', 'other', 'any', 'some', 'more', 'most', 'via', 'using', 'use', 'than', 'then', 'there', 'if', 'so', 'not', 'no',
])

/**
 * Content-word overlap: the share of the shorter text's meaningful words that
 * also appear in the longer one. Short paraphrases of a longer point
 * ("ScholarCal as a unified calendar" / "ScholarCal: unified calendar
 * integrating Google, Outlook, and Canvas") group; different points that share
 * one word ("Privacy and security" / "Privacy-aware scheduling") do not.
 */
export class ContentWordOverlap implements TextSimilarity {
  constructor(private readonly threshold = 0.6, private readonly minSharedWords = 2) {}

  same(left: string, right: string): boolean {
    const a = contentWords(left)
    const b = contentWords(right)
    if (a.size === 0 || b.size === 0) return false
    let shared = 0
    for (const word of a) if (b.has(word)) shared += 1
    const required = Math.min(this.minSharedWords, a.size, b.size)
    return shared >= required && shared / Math.min(a.size, b.size) >= this.threshold
  }
}

function contentWords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[’']s\b/g, '')
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !STOPWORDS.has(word))
    .map(stem)
  return new Set(words)
}

/** Just enough stemming that "manager", "managing" and "manage" match. */
function stem(word: string): string {
  for (const suffix of ['ing', 'ed', 'er', 'es', 's', 'e']) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 4 && !(suffix === 's' && word.endsWith('ss'))) {
      return word.slice(0, -suffix.length)
    }
  }
  return word
}

export type DigestLimits = { questions: number; topics: number; insights: number }

/** How many of each kind the meeting view shows before "Show more". */
export const DEFAULT_DIGEST_LIMITS: DigestLimits = { questions: 5, topics: 8, insights: 5 }

export type DigestList<T> = {
  /** The most-discussed points, most-discussed first. */
  shown: T[]
  /** Everything else, in the same order, for the fold. */
  more: T[]
}

export type LectureNotesDigest = {
  questions: DigestList<LectureNotes['questions'][number]>
  topics: DigestList<LectureNotes['topics'][number]>
  insights: DigestList<LectureNotes['insights'][number]>
}

type Group<T> = { lead: T; mentions: number; order: number }

export class LectureNotesDigester {
  constructor(
    private readonly similarity: TextSimilarity = new ContentWordOverlap(),
    private readonly limits: DigestLimits = DEFAULT_DIGEST_LIMITS,
  ) {}

  digest(notes: LectureNotes): LectureNotesDigest {
    return {
      questions: this.split(
        this.group(notes.questions, (lead, next) => {
          if (!lead.answer && next.answer) lead.answer = next.answer
        }),
        this.limits.questions,
      ),
      topics: this.split(this.group(notes.topics), this.limits.topics),
      insights: this.split(this.group(notes.insights), this.limits.insights),
    }
  }

  /**
   * Groups items in the order given (transcript order), keeping the first
   * wording of each point and counting how many wordings it had.
   */
  private group<T extends { text: string }>(items: readonly T[], merge?: (lead: T, next: T) => void): T[] {
    const groups: Group<T>[] = []
    items.forEach((item, order) => {
      const existing = groups.find((group) => this.similarity.same(group.lead.text, item.text))
      if (existing) {
        existing.mentions += 1
        merge?.(existing.lead, item)
        return
      }
      groups.push({ lead: { ...item }, mentions: 1, order })
    })
    return groups
      .sort((left, right) => right.mentions - left.mentions || left.order - right.order)
      .map((group) => group.lead)
  }

  private split<T>(ranked: T[], limit: number): DigestList<T> {
    const shown = Math.max(0, limit)
    return { shown: ranked.slice(0, shown), more: ranked.slice(shown) }
  }
}
