import { z } from 'zod'

// History metadata is client-writable. Restore only display fields, never actions or tool output.
const receipt = z.object({
  workflowId: z.string(), status: z.string(),
  steps: z.array(z.object({
    id: z.string(), step_order: z.number(), action: z.string(), status: z.string(),
    params: z.object({
      title: z.string().nullish(), date: z.string().nullish(), end_date: z.string().nullish(),
      start_time: z.string().nullish(), end_time: z.string().nullish(), all_day: z.boolean().nullish(),
    }).nullish(),
  })),
})

export function workflowReceipt(value: unknown) {
  const parsed = receipt.safeParse(value)
  if (!parsed.success) return undefined
  const steps = parsed.data.steps.filter(step => step.action === 'create_event')
  return steps.length ? { ...parsed.data, steps, awaitingStep: null } : undefined
}

export function revealSteps(count: number, show: (count: number) => void) {
  let visible = 1
  show(visible)
  if (count <= 1) return
  const timer = setInterval(() => {
    show(++visible)
    if (visible >= count) clearInterval(timer)
  }, 220)
  return () => clearInterval(timer)
}
