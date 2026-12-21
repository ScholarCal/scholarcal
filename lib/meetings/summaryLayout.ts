/**
 * MTG-010: the one fixed layout every meeting summary uses.
 *
 * The owner's rule (2026-12-02): "the rules should never change this". The
 * summary used to switch layouts on a guess about the recording — lecture
 * sections for a class, "Overview / Discussion / Next Steps" for anything the
 * model decided was a conversation — so an advising meeting arrived without
 * Key Concepts and looked like a different, worse product. Every recording now
 * gets the same sections in the same order.
 *
 * The layout is one object used in two places, so they cannot drift apart:
 * - `promptInstructions()` tells the model which sections to write;
 * - `conform()` enforces them on whatever the model actually wrote, re-filing
 *   the model's own bullets under the fixed headings. It never pulls in
 *   transcript lines (ACC-MTG-007): a summary is always in the model's words.
 */

export type SummarySectionSpec = {
  /** The heading as it appears in the summary, e.g. "Key Concepts". */
  heading: string
  /** What belongs here, for the model. */
  guidance: string
  /** The single bullet written when the meeting had nothing for this section. */
  emptyBullet: string
  /** Other headings a model may use for the same content (case-insensitive). */
  aliases: readonly string[]
}

type ParsedSection = { heading: string | null; lines: string[] }

function normalizeHeading(text: string): string {
  return text
    .replace(/[*_`#:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

const HEADING_LINE = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/
/** A bold line on its own ("**Overview**") is how models sometimes write a heading. */
const BOLD_HEADING_LINE = /^\s*\*\*([^*]+?):?\*\*:?\s*$/

export class SummaryLayout {
  private readonly byHeading = new Map<string, number>()

  constructor(readonly sections: readonly SummarySectionSpec[]) {
    if (sections.length === 0) throw new Error('A summary layout needs at least one section')
    sections.forEach((section, index) => {
      for (const name of [section.heading, ...section.aliases]) {
        this.byHeading.set(normalizeHeading(name), index)
      }
    })
  }

  get headings(): string[] {
    return this.sections.map((section) => section.heading)
  }

  /** The part of the system prompt that fixes the summary's sections. */
  promptInstructions(): string {
    const lines = this.sections.map((section) => `    ## ${section.heading} (${section.guidance})`)
    return [
      '  Use exactly these sections, in this order, for every recording (a lecture, an advising meeting, a call, anything):',
      ...lines,
      '  Never rename, add, drop or reorder a section. Use short, plain bullet points.',
      '  If a section has nothing relevant, write one bullet saying so.',
    ].join('\n')
  }

  /** Whether the markdown already has exactly this layout's headings, in order. */
  matches(markdown: string): boolean {
    const found = this.parse(markdown)
      .filter((section) => section.heading !== null)
      .map((section) => normalizeHeading(section.heading as string))
    const expected = this.sections.map((section) => normalizeHeading(section.heading))
    return found.length === expected.length && found.every((heading, index) => heading === expected[index])
  }

  /**
   * The markdown rewritten into this layout.
   *
   * Bullets under a recognised heading (or one of its aliases) stay in that
   * section; bullets under any other heading, or before the first heading, go
   * to the first section so nothing the model wrote is lost. A section left
   * empty gets its "nothing here" bullet. Returns '' for empty input so the
   * caller can still fall back.
   */
  conform(markdown: string): string {
    if (!markdown.trim()) return ''
    if (this.matches(markdown)) return markdown.trim()

    const buckets: string[][] = this.sections.map(() => [])
    for (const section of this.parse(markdown)) {
      const index = section.heading === null ? 0 : this.byHeading.get(normalizeHeading(section.heading)) ?? 0
      const lines = trimBlankEdges(section.lines)
      if (lines.length > 0) {
        if (buckets[index].length > 0) buckets[index].push('')
        buckets[index].push(...lines)
      }
    }

    return this.sections
      .map((section, index) => {
        const body = buckets[index].length > 0 ? buckets[index] : [`- ${section.emptyBullet}`]
        return [`## ${section.heading}`, ...body].join('\n')
      })
      .join('\n\n')
  }

  /**
   * The section a line opens, if any. A top-level heading ("#", "##") always
   * opens a section. A smaller heading or a bold line only does when it names
   * one of this layout's sections; otherwise it is a sub-label inside the
   * current section ("### Depth-first traversals") and stays as content.
   */
  private sectionHeading(line: string): string | null {
    const markdownHeading = HEADING_LINE.exec(line)
    if (markdownHeading) {
      const text = markdownHeading[2].trim()
      if (markdownHeading[1].length <= 2 || this.byHeading.has(normalizeHeading(text))) return text
      return null
    }
    const bold = BOLD_HEADING_LINE.exec(line)
    if (bold && this.byHeading.has(normalizeHeading(bold[1]))) return bold[1].trim()
    return null
  }

  private parse(markdown: string): ParsedSection[] {
    const sections: ParsedSection[] = [{ heading: null, lines: [] }]
    let inFence = false
    for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
      if (/^\s*```/.test(line)) inFence = !inFence
      const heading = inFence ? null : this.sectionHeading(line)
      if (heading) {
        sections.push({ heading, lines: [] })
      } else {
        sections[sections.length - 1].lines.push(line)
      }
    }
    return sections.filter((section) => section.heading !== null || section.lines.some((line) => line.trim()))
  }
}

function trimBlankEdges(lines: string[]): string[] {
  let start = 0
  let end = lines.length
  while (start < end && !lines[start].trim()) start += 1
  while (end > start && !lines[end - 1].trim()) end -= 1
  return lines.slice(start, end)
}

/**
 * The layout ScholarCal uses for every meeting summary: the lecture sections
 * the owner's earlier summaries had. Conversation headings are aliases, so a
 * model that slips back into "Overview / Discussion / Next Steps" is still
 * filed under these.
 */
export const MEETING_SUMMARY_LAYOUT = new SummaryLayout([
  {
    heading: 'Key Concepts',
    guidance: 'the main ideas, topics and points discussed, 4 to 8 bullets',
    emptyBullet: 'No key concepts were identified in this recording.',
    aliases: ['Overview', 'Summary', 'Discussion', 'Main Points', 'Key Points', 'Key Topics', 'Topics', 'Highlights', 'Key Takeaways', 'Takeaways', 'Concepts'],
  },
  {
    heading: 'Worked Examples',
    guidance: 'concrete examples, cases, demos or problems walked through, up to 4 bullets',
    emptyBullet: 'No worked examples came up in this recording.',
    aliases: ['Examples', 'Example', 'Worked Example', 'Case Studies', 'Demos', 'Demonstrations'],
  },
  {
    heading: 'Quick Checks',
    guidance: 'short review points or questions to test understanding of the key concepts, 3 to 5 bullets',
    emptyBullet: 'What is the main idea from this recording?',
    aliases: ['Quick Check', 'Review', 'Review Questions', 'Check Your Understanding', 'Self-Check', 'Quiz', 'Practice Questions', 'Questions'],
  },
])
