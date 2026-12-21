/**
 * STD-007: flashcards studied on the desktop companion's robot, with no panel.
 * The robot points at one card; a click flips it to the answer and a
 * right-click asks for the next card. Moving on after flipping counts as
 * remembered (Good, STD-005), so the card returns on schedule; moving on
 * without flipping skips it, so it stays due.
 *
 * The robot window has no network, so the companion page runs this session
 * and sends each card to the robot. Loading and saving are injected so the
 * session is tested without fetch.
 */
import type { ReviewGrade } from './spacedRepetition'
import { afterGrade, createReviewQueue, currentCard, skip, startSession, type StudyCardDto, type StudySession } from './studySession'

/** What the robot shows: a card, or a closing line once the deck is done. */
export type RobotStudyCard =
  | { front: string; back: string; label: string; index: number; total: number }
  | { done: string }

export interface RobotStudyDeck {
  /** The due queue (due, then new). */
  load(): Promise<StudyCardDto[]>
  save(card: StudyCardDto, grade: ReviewGrade): Promise<void>
}

export class RobotStudySession {
  private session: StudySession | null = null
  private run = 0
  private readonly enqueue = createReviewQueue()

  constructor(private readonly deck: RobotStudyDeck, private readonly show: (card: RobotStudyCard) => void) {}

  async start(): Promise<void> {
    const run = ++this.run
    let cards: StudyCardDto[]
    try {
      cards = await this.deck.load()
    } catch {
      if (run === this.run) this.show({ done: 'Could not load your flashcards. Try again in a moment.' })
      return
    }
    if (run !== this.run) return
    this.session = startSession(cards)
    this.present()
  }

  /**
   * Right-click: Good when the answer was seen, otherwise a skip. `index` names
   * the card the robot was showing; a Next for any other card (a repeat that
   * raced the next card) is ignored, so it never grades a card not yet seen.
   */
  next(flipped: boolean, index?: number): void {
    const session = this.session
    const card = session ? currentCard(session) : null
    if (!session || !card) return
    if (index !== undefined && index !== session.index) return
    if (flipped) {
      this.session = afterGrade(session, 'good')
      void this.enqueue(card.key, () => this.deck.save(card, 'good')).catch(() => undefined)
    } else {
      this.session = skip(session)
    }
    this.present()
  }

  stop(): void {
    this.run++
    this.session = null
  }

  private present(): void {
    const session = this.session
    if (!session) return
    const card = currentCard(session)
    if (!card) {
      this.show({ done: session.reviewed > 0 ? `Done: ${session.reviewed} reviewed. Nice work.` : session.cards.length > 0 ? 'That’s all for now.' : 'Nothing due right now.' })
      this.session = null
      return
    }
    this.show({ front: card.front, back: card.back, label: card.noteTitle, index: session.index, total: session.cards.length })
  }
}
