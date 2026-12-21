import { describe, expect, it, vi } from 'vitest'
import { RobotStudySession, type RobotStudyCard } from './robotStudy'
import type { StudyCardDto } from './studySession'

const card = (key: string): StudyCardDto => ({
  key, noteId: 'n1', noteTitle: 'PHYS 211', courseName: null, kind: 'formula', front: `${key} front`, back: `${key} back`,
  status: 'due', due_at: null, interval_days: 1, repetitions: 1,
})

function setup(load: () => Promise<StudyCardDto[]>) {
  const shown: RobotStudyCard[] = []
  const save = vi.fn(async () => undefined)
  const session = new RobotStudySession({ load, save }, (value) => shown.push(value))
  return { shown, save, session }
}

describe('flashcards on the robot (STD-007)', () => {
  it('TC-STD-007-01 shows one card at a time; next after flipping saves Good, next without flipping skips', async () => {
    const { shown, save, session } = setup(async () => [card('a'), card('b'), card('c')])
    await session.start()
    expect(shown.at(-1)).toEqual({ front: 'a front', back: 'a back', label: 'PHYS 211', index: 0, total: 3 })
    session.next(true)
    await new Promise((done) => setTimeout(done))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ key: 'a' }), 'good')
    expect(shown.at(-1)).toMatchObject({ front: 'b front', index: 1 })
    session.next(false)
    await new Promise((done) => setTimeout(done))
    expect(save).toHaveBeenCalledTimes(1)
    expect(shown.at(-1)).toMatchObject({ front: 'c front', index: 2 })
    session.next(true)
    expect(shown.at(-1)).toEqual({ done: 'Done: 2 reviewed. Nice work.' })
    // Nothing happens once the deck is done.
    session.next(true)
    expect(shown).toHaveLength(4)
  })

  it('TC-STD-007-07 says so when nothing is due or the deck cannot load, and a stopped session ignores a late load', async () => {
    const empty = setup(async () => [])
    await empty.session.start()
    expect(empty.shown).toEqual([{ done: 'Nothing due right now.' }])

    const failing = setup(async () => { throw new Error('offline') })
    await failing.session.start()
    expect(failing.shown[0]).toMatchObject({ done: expect.stringContaining('Could not load') })

    let resolve!: (cards: StudyCardDto[]) => void
    const late = setup(() => new Promise((done) => { resolve = done }))
    const started = late.session.start()
    late.session.stop()
    resolve([card('a')])
    await started
    expect(late.shown).toEqual([])
  })

  it('TC-STD-007-10 a Next naming a card other than the one showing is ignored, so an unseen card is never graded', async () => {
    const { shown, save, session } = setup(async () => [card('a'), card('b'), card('c')])
    await session.start()
    session.next(true, 0)
    session.next(true, 0)
    await new Promise((done) => setTimeout(done))
    expect(save).toHaveBeenCalledTimes(1)
    expect(shown.at(-1)).toMatchObject({ front: 'b front', index: 1 })
  })

  it('TC-STD-007-08 a failed save never stops the deck from moving on', async () => {
    const shown: RobotStudyCard[] = []
    const session = new RobotStudySession({ load: async () => [card('a'), card('b')], save: async () => { throw new Error('offline') } }, (value) => shown.push(value))
    await session.start()
    session.next(true)
    expect(shown.at(-1)).toMatchObject({ front: 'b front' })
  })
})
