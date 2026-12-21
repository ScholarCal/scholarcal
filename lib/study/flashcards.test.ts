import { describe, expect, it } from 'vitest'
import {
  MAX_BACK,
  MAX_CARDS_PER_NOTE,
  cardKey,
  cleanInline,
  deriveNoteFlashcards,
  promptForCard,
  searchFlashcards,
  shortAnswer,
  splitSentences,
} from './flashcards'

const NOTE_ID = '10000000-0000-4000-8000-000000000001'

function note(markdown: string, extra: Partial<Parameters<typeof deriveNoteFlashcards>[0]> = {}) {
  return { id: NOTE_ID, title: 'EE 120 · Lecture 5', course_name: 'EE 120', content_markdown: markdown, plain_text: markdown, ...extra }
}

describe('deriveNoteFlashcards (STD-001)', () => {
  it('TC-STD-001-01 turns Q:/A: pairs into cards, answers spanning lines', () => {
    const cards = deriveNoteFlashcards(note('Q: What does a Karnaugh map minimize?\nA: Boolean expressions,\nby grouping adjacent ones.\n\nQ: Unanswered question?'))
    expect(cards).toEqual([
      expect.objectContaining({ kind: 'qa', front: 'What does a Karnaugh map minimize?', back: 'Boolean expressions, by grouping adjacent ones.' }),
    ])
  })

  it('TC-STD-001-02 reads definition lines in every supported form, skipping metadata labels and links', () => {
    const cards = deriveNoteFlashcards(note([
      '- Mitochondria :: powerhouse of the cell',
      '- **Entropy**: a measure of disorder in a system',
      '**Enthalpy:** total heat content of a system',
      'Ohm\'s law — voltage equals current times resistance',
      'Date: Monday 4 November',
      'Link: https://example.com/slides',
      'Speaker: Prof. Hale',
      'This sentence just has a colon: in the middle of it and is long',
    ].join('\n')))
    expect(cards.map((card) => [card.kind, card.front, card.back])).toEqual([
      ['definition', 'Mitochondria', 'powerhouse of the cell'],
      ['definition', 'Entropy', 'a measure of disorder in a system'],
      ['definition', 'Enthalpy', 'total heat content of a system'],
      ['definition', "Ohm's law", 'voltage equals current times resistance'],
    ])
  })

  it('TC-STD-001-03 pairs a question line with the line that answers it', () => {
    const cards = deriveNoteFlashcards(note('Why does the sky look blue?\nRayleigh scattering favours short wavelengths.\n\nIs this left hanging?'))
    expect(cards).toEqual([
      expect.objectContaining({ kind: 'question', front: 'Why does the sky look blue?', back: 'Rayleigh scattering favours short wavelengths.' }),
    ])
  })

  it('TC-STD-001-04 uses non-generic headings with their section, ignoring summary headings', () => {
    const cards = deriveNoteFlashcards(note('## Summary\nWe covered a lot of things today.\n\n## Fourier transform\nDecomposes a signal into its frequencies.\nUsed everywhere in DSP.\n\n## Empty\nok'))
    expect(cards).toEqual([
      expect.objectContaining({ kind: 'heading', front: 'Fourier transform', back: 'Decomposes a signal into its frequencies. Used everywhere in DSP.' }),
    ])
  })

  it('TC-STD-001-05 makes no whole-note card: a note with nothing card-shaped yields no cards', () => {
    expect(deriveNoteFlashcards(note('Just a few loose thoughts about the midterm review plan'))).toEqual([])
    expect(deriveNoteFlashcards(note('hi there'))).toEqual([])
  })

  it('TC-STD-001-09 keeps every answer short: at most three sentences and 280 characters', () => {
    const long = Array.from({ length: 6 }, (_, i) => `Sentence number ${i + 1} explains a part of it.`).join(' ')
    const [card] = deriveNoteFlashcards(note(`# Fourier transform\n${long}`))
    expect(card.back).toBe('Sentence number 1 explains a part of it. Sentence number 2 explains a part of it. Sentence number 3 explains a part of it.')
    expect(shortAnswer('x'.repeat(400))).toBeNull()
    expect(deriveNoteFlashcards(note(`Entropy :: ${'very '.repeat(80)}long`))).toEqual([])
    for (const each of deriveNoteFlashcards(note(`Q: Why?\nA: ${long}\n\n# Topic\n${long}`))) expect(each.back.length).toBeLessThanOrEqual(MAX_BACK)
  })

  it('TC-STD-001-10 turns formula lines into formula cards', () => {
    const cards = deriveNoteFlashcards(note('# Compound interest\nA = P(1 + r/n)^(nt)\nKinetic energy: KE = 1/2 m v^2\nThe plan = whatever we agreed on in the meeting last week with everyone there'))
    expect(cards.map((card) => [card.kind, card.front, card.back])).toEqual([
      ['formula', 'Compound interest: A = ?', 'A = P(1 + r/n)^(nt)'],
      ['formula', 'Kinetic energy', 'KE = 1/2 m v^2'],
      ['heading', 'Compound interest', 'The plan = whatever we agreed on in the meeting last week with everyone there'],
    ])
    expect(promptForCard(cards[0])).toBe('Compound interest: A = ?')
    expect(promptForCard(cards[1])).toBe('Formula: Kinetic energy')
  })

  it('TC-STD-001-06 keys survive answer edits but not prompt rewording, and are scoped to the note', () => {
    const before = deriveNoteFlashcards(note('Entropy :: total disorder'))[0]
    const editedAnswer = deriveNoteFlashcards(note('Entropy :: a measure of disorder'))[0]
    const reworded = deriveNoteFlashcards(note('Thermodynamic entropy :: total disorder'))[0]
    expect(editedAnswer.key).toBe(before.key)
    expect(reworded.key).not.toBe(before.key)
    expect(before.key.startsWith(`n:${NOTE_ID}:`)).toBe(true)
    expect(cardKey('other', 'Entropy')).not.toBe(before.key)
  })

  it('TC-STD-001-07 de-duplicates prompts and caps cards per note', () => {
    const lines = Array.from({ length: 60 }, (_, index) => `Term ${index} alpha :: definition number ${index}`)
    lines.push('Term 0 alpha :: duplicate')
    expect(deriveNoteFlashcards(note(lines.join('\n')))).toHaveLength(MAX_CARDS_PER_NOTE)
  })

  it('TC-STD-001-08 cleans inline markdown', () => {
    expect(cleanInline('- [ ] **Bold** and *em* with `code` and [a link](https://x.y)')).toBe('Bold and em with code and a link')
  })
})

describe('searchFlashcards (STD-002)', () => {
  const cards = deriveNoteFlashcards(note([
    'Karnaugh map :: grid for simplifying boolean logic',
    'Boolean algebra :: algebra of true and false values',
    'De Morgan :: negation flips and/or in boolean expressions',
  ].join('\n')))

  it('TC-STD-002-01 requires every word and ranks front matches first', () => {
    expect(searchFlashcards(cards, 'boolean').map((card) => card.front)).toEqual(['Boolean algebra', 'Karnaugh map', 'De Morgan'])
    expect(searchFlashcards(cards, 'boolean map').map((card) => card.front)).toEqual(['Karnaugh map'])
    expect(searchFlashcards(cards, 'nonexistent')).toEqual([])
  })

  it('TC-STD-002-02 matches the note title and course too', () => {
    expect(searchFlashcards(cards, 'ee 120')).toHaveLength(3)
  })
})

describe('promptForCard', () => {
  it('TC-STD-004-05 asks a question for every kind of card', () => {
    expect(promptForCard({ kind: 'definition', front: 'Entropy' })).toBe('Define: Entropy')
    expect(promptForCard({ kind: 'heading', front: 'Fourier transform' })).toBe('Explain: Fourier transform')
    expect(promptForCard({ kind: 'qa', front: 'Why?' })).toBe('Why?')
  })
})

describe('review fixes (STD-001)', () => {
  it('TC-STD-001-11 keeps decimals and abbreviations whole when cutting answers', () => {
    expect(deriveNoteFlashcards(note('Annual rate: r = 0.05')).map((card) => card.back)).toEqual(['r = 0.05'])
    expect(shortAnswer('Rates near 0.05 are typical, e.g. for savings. Second one. Third one. Fourth one.')).toBe('Rates near 0.05 are typical, e.g. for savings. Second one. Third one.')
  })

  it('TC-STD-001-12 makes a card from a bare compact product, but not from prose', () => {
    expect(deriveNoteFlashcards(note("# Newton's second law\nF = ma")).map((card) => [card.kind, card.front, card.back])).toEqual([
      ['formula', "Newton's second law: F = ?", 'F = ma'],
    ])
    expect(deriveNoteFlashcards(note('V = IR')).map((card) => card.front)).toEqual(['V = ?'])
    expect(deriveNoteFlashcards(note('Plan = whatever we agreed'))).toEqual([])
  })

  it('TC-STD-001-13 a question whose answer line became a formula card is not answered by the next line', () => {
    const cards = deriveNoteFlashcards(note('What is the speed formula?\nv = d / t\nUse SI units.'))
    expect(cards.map((card) => [card.kind, card.back])).toEqual([['formula', 'v = d / t']])
  })

  it('TC-STD-001-14 splits sentences that start lowercase or accented, and never turns metadata into a formula', () => {
    const text = 'The test assumes independent samples. p-values measure evidence against the null. A smaller value gives stronger evidence. Choose the threshold first.'
    expect(shortAnswer(text)).toBe('The test assumes independent samples. p-values measure evidence against the null. A smaller value gives stronger evidence.')
    expect(splitSentences('Un. Élan vital. Trois.')).toEqual(['Un.', 'Élan vital.', 'Trois.'])
    expect(splitSentences('Use a prior, e.g. Beta. Then update.')).toEqual(['Use a prior, e.g. Beta.', 'Then update.'])
    expect(deriveNoteFlashcards(note('Who is the course TA?\nTA = Alex')).map((card) => [card.kind, card.front, card.back])).toEqual([
      ['question', 'Who is the course TA?', 'TA = Alex'],
    ])
    expect(deriveNoteFlashcards(note('F = ma\nV = IR')).map((card) => card.front)).toEqual(['F = ?', 'V = ?'])
  })

  it('TC-STD-001-15 keeps whole formulas, ends sentences at a closing etc., and accepts one-letter symbols and two-letter products', () => {
    expect(deriveNoteFlashcards(note('Multinomial coefficient: M = n! / (a! b! c! d!)')).map((card) => card.back))
      .toEqual(['M = n! / (a! b! c! d!)'])
    expect(shortAnswer('Use standard units like meters, seconds, etc. Record the distance. Record the time. Divide distance by time.'))
      .toBe('Use standard units like meters, seconds, etc. Record the distance. Record the time.')
    expect(splitSentences('Lists, etc. are fine. Next.')).toEqual(['Lists, etc. are fine.', 'Next.'])
    expect(splitSentences('Use a prior, e.g. Beta. Then update.')).toEqual(['Use a prior, e.g. Beta.', 'Then update.'])
    expect(deriveNoteFlashcards(note('A = lw')).map((card) => [card.front, card.back])).toEqual([['A = ?', 'A = lw']])
    expect(deriveNoteFlashcards(note('E = Pt')).map((card) => [card.front, card.back])).toEqual([['E = ?', 'E = Pt']])
    expect(deriveNoteFlashcards(note('Who is the course TA?\nTA = Alex')).map((card) => card.kind)).toEqual(['question'])
  })
})
