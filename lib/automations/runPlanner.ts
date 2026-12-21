import type { AutomationStep } from './schema'

type RiskLevel = 'LOW' | 'MED' | 'HIGH' | 'IRREVERSIBLE'

export type PlannedRunStep = {
  id: string
  run_id: string
  user_id: string
  step_order: number
  contract_type: string
  risk_level: RiskLevel
  status: 'pending' | 'awaiting_confirmation'
  requires_confirmation: boolean
  depends_on_step_ids: string[]
  preconditions: string[]
  postconditions: string[]
  write_set: string[]
  step_idempotency_key: string
  step_expires_at: string
  payload: Record<string, unknown>
}

export type PlanRunResult =
  | { ok: true; steps: PlannedRunStep[]; hasImmediateConfirmation: boolean }
  | { ok: false; error: string }

function dedupeNumbers(input: number[]): number[] {
  return Array.from(new Set(input)).sort((a, b) => a - b)
}

function hasPath(from: number, to: number, dependsOn: number[][]): boolean {
  const seen = new Set<number>()
  const stack = [from]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (current === to) return true
    if (seen.has(current)) continue
    seen.add(current)
    for (const dep of dependsOn[current] ?? []) stack.push(dep)
  }
  return false
}

function hasCycle(dependsOn: number[][]): boolean {
  const visiting = new Set<number>()
  const visited = new Set<number>()

  const visit = (node: number): boolean => {
    if (visiting.has(node)) return true
    if (visited.has(node)) return false
    visiting.add(node)
    for (const dep of dependsOn[node] ?? []) {
      if (visit(dep)) return true
    }
    visiting.delete(node)
    visited.add(node)
    return false
  }

  for (let i = 0; i < dependsOn.length; i += 1) {
    if (visit(i)) return true
  }
  return false
}

export function planRunSteps(
  runId: string,
  userId: string,
  baseIdempotencyKey: string,
  steps: AutomationStep[],
  now = new Date(),
): PlanRunResult {
  if (!steps.length) return { ok: false, error: 'Automation has no steps' }

  const normalizedDepends: number[][] = []
  const writeSets: string[][] = []

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i]
    const depends = dedupeNumbers((step.depends_on ?? []).filter((n) => Number.isInteger(n)))

    if (depends.some((d) => d < 0 || d >= steps.length)) {
      return { ok: false, error: `Step ${i + 1} has invalid dependency index` }
    }
    if (depends.includes(i)) {
      return { ok: false, error: `Step ${i + 1} cannot depend on itself` }
    }

    normalizedDepends.push(depends)
    writeSets.push(Array.from(new Set(step.write_set ?? [])))
  }

  if (hasCycle(normalizedDepends)) {
    return { ok: false, error: 'Dependency cycle detected in workflow steps' }
  }

  for (let i = 0; i < steps.length; i += 1) {
    for (let j = i + 1; j < steps.length; j += 1) {
      const intersection = writeSets[i].filter((path) => writeSets[j].includes(path))
      if (intersection.length === 0) continue

      const ordered = hasPath(j, i, normalizedDepends) || hasPath(i, j, normalizedDepends)
      if (!ordered) {
        return {
          ok: false,
          error: `Write-set conflict between steps ${i + 1} and ${j + 1}. Add depends_on ordering.`,
        }
      }
    }
  }

  const stepIds = steps.map(() => crypto.randomUUID())
  const plannedSteps: PlannedRunStep[] = steps.map((step, index) => {
    const ttlSeconds = step.ttl_seconds ?? 3600
    const stepExpiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString()
    const dependencies = normalizedDepends[index].map((depIndex) => stepIds[depIndex])
    const requiresConfirmation = step.confirm ?? false

    return {
      id: stepIds[index],
      run_id: runId,
      user_id: userId,
      step_order: index,
      contract_type: step.contract,
      risk_level: step.risk,
      status: requiresConfirmation && dependencies.length === 0 ? 'awaiting_confirmation' : 'pending',
      requires_confirmation: requiresConfirmation,
      depends_on_step_ids: dependencies,
      preconditions: step.preconditions ?? [],
      postconditions: step.postconditions ?? [],
      write_set: writeSets[index],
      step_idempotency_key: `${baseIdempotencyKey}:step:${index}`,
      step_expires_at: stepExpiresAt,
      payload: step.payload ?? {},
    }
  })

  const hasImmediateConfirmation = plannedSteps.some((s) => s.status === 'awaiting_confirmation')
  return { ok: true, steps: plannedSteps, hasImmediateConfirmation }
}
