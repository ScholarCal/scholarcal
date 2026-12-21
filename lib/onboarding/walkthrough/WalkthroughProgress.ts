import type { WalkthroughEnvironment, WalkthroughStep } from './WalkthroughStep'

/** The shape stored in `user_settings.walkthrough_progress`. */
export type PersistedWalkthroughProgress = {
  current_step_id: string | null
  completed: string[]
  skipped: string[]
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

/**
 * Where someone is in the intro. Immutable: every transition returns a new value.
 *
 * Persisted because the intro sends people away. Connecting Google or Microsoft
 * is a full-page OAuth redirect, and coming back must land them on the step they
 * left, not step one.
 *
 * Steps the environment cannot run are never current. They are simply not in
 * the sequence, so the progress count stays honest.
 */
export class WalkthroughProgress {
  private constructor(
    private readonly sequence: readonly WalkthroughStep[],
    readonly currentStepId: string | null,
    readonly completed: readonly string[],
    readonly skipped: readonly string[],
  ) {}

  static start(steps: readonly WalkthroughStep[], env: WalkthroughEnvironment): WalkthroughProgress {
    const sequence = steps.filter((step) => step.isAvailable(env))
    return new WalkthroughProgress(sequence, sequence[0]?.id ?? null, [], [])
  }

  /**
   * Pick up from stored progress. Anything unreadable starts over. Restarting
   * the intro is recoverable, a crash on sign-in is not.
   */
  static resume(
    raw: unknown,
    steps: readonly WalkthroughStep[],
    env: WalkthroughEnvironment,
    /**
     * Ids of steps that no longer exist → the step that took over their job,
     * or null when a bookmark on that step means the intro is already done.
     * Lets a bookmark written by an older intro resume sensibly.
     */
    legacy: Readonly<Record<string, string | null>> = {},
  ): WalkthroughProgress {
    const fresh = WalkthroughProgress.start(steps, env)
    if (!raw || typeof raw !== 'object') return fresh

    const record = raw as Record<string, unknown>
    const mapIds = (ids: string[]) => {
      const out = [...ids]
      for (const id of ids) {
        const mapped = legacy[id]
        if (typeof mapped === 'string' && !out.includes(mapped)) out.push(mapped)
      }
      return out
    }
    // Old ids stay in the lists (the Getting started checklist reads some of
    // them); the ids they map to are added so the new steps count as dealt with.
    const completed = isStringArray(record.completed) ? mapIds(record.completed) : []
    const skipped = (isStringArray(record.skipped) ? mapIds(record.skipped) : [])
      .filter((id) => !completed.includes(id))
    let storedId = typeof record.current_step_id === 'string' ? record.current_step_id : null

    if (storedId !== null && Object.prototype.hasOwnProperty.call(legacy, storedId)
      && !fresh.sequence.some((step) => step.id === storedId)) {
      const mapped = legacy[storedId]
      // Past everything the current intro covers: finished, not restarted.
      if (mapped === null) return new WalkthroughProgress(fresh.sequence, null, completed, skipped)
      storedId = mapped
    }

    // A stored step that has since been removed or is unavailable here (say, the
    // notifications step on a browser without the API) falls through to the
    // first step not yet dealt with.
    const current = fresh.sequence.find((step) => step.id === storedId)
      ?? fresh.sequence.find((step) => !completed.includes(step.id) && !skipped.includes(step.id))

    if (!current) return fresh
    return new WalkthroughProgress(fresh.sequence, current.id, completed, skipped)
  }

  get current(): WalkthroughStep | null {
    return this.sequence.find((step) => step.id === this.currentStepId) ?? null
  }

  /** Zero-based index of the current step, and the length of the sequence. */
  get position(): { index: number; total: number } {
    return {
      index: this.sequence.findIndex((step) => step.id === this.currentStepId),
      total: this.sequence.length,
    }
  }

  get isFinished(): boolean {
    return this.currentStepId === null
  }

  get canGoBack(): boolean {
    return this.position.index > 0
  }

  /** The person did the step. */
  complete(): WalkthroughProgress {
    const id = this.currentStepId
    if (!id) return this
    return this.advance(
      this.completed.includes(id) ? this.completed : [...this.completed, id],
      this.skipped.filter((value) => value !== id),
    )
  }

  /** The person moved on without doing the step. */
  skip(): WalkthroughProgress {
    const id = this.currentStepId
    if (!id) return this
    if (this.completed.includes(id)) return this.advance(this.completed, this.skipped)
    return this.advance(
      this.completed,
      this.skipped.includes(id) ? this.skipped : [...this.skipped, id],
    )
  }

  back(): WalkthroughProgress {
    const { index } = this.position
    if (index <= 0) return this
    return new WalkthroughProgress(this.sequence, this.sequence[index - 1].id, this.completed, this.skipped)
  }

  /** Leave the intro now. Everything not done counts as skipped. */
  skipAll(): WalkthroughProgress {
    const remaining = this.sequence
      .map((step) => step.id)
      .filter((id) => !this.completed.includes(id) && !this.skipped.includes(id))
    return new WalkthroughProgress(this.sequence, null, this.completed, [...this.skipped, ...remaining])
  }

  toJSON(): PersistedWalkthroughProgress {
    return {
      current_step_id: this.currentStepId,
      completed: [...this.completed],
      skipped: [...this.skipped],
    }
  }

  /**
   * Move to the next step not already completed. A completed step is only
   * ever ahead of the current one after Back, or after resuming an older
   * intro's bookmark whose order differed; either way it is not asked twice.
   */
  private advance(completed: readonly string[], skipped: readonly string[]): WalkthroughProgress {
    const next = this.sequence
      .slice(this.position.index + 1)
      .find((step) => !completed.includes(step.id))
    return new WalkthroughProgress(this.sequence, next?.id ?? null, completed, skipped)
  }

  /**
   * Record an id as done without moving. Used for things done outside the
   * intro's own screens (the checklist's invite link, a schedule upload).
   */
  mark(id: string): WalkthroughProgress {
    if (this.completed.includes(id)) return this
    return new WalkthroughProgress(this.sequence, this.currentStepId, [...this.completed, id], this.skipped.filter((value) => value !== id))
  }
}
