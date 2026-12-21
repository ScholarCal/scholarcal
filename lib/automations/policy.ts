import type { AutomationStep } from './schema'

export type ProductTier = 'free' | 'pro' | 'max' | 'team_pro' | 'team_max' | 'dev'

type PlanPolicy = {
  allowGmailSend: boolean
  allowDestructiveGmailClean: boolean
}

const PLAN_POLICY: Record<ProductTier, PlanPolicy> = {
  free: { allowGmailSend: false, allowDestructiveGmailClean: false },
  pro: { allowGmailSend: true, allowDestructiveGmailClean: true },
  max: { allowGmailSend: true, allowDestructiveGmailClean: true },
  team_pro: { allowGmailSend: true, allowDestructiveGmailClean: true },
  team_max: { allowGmailSend: true, allowDestructiveGmailClean: true },
  dev: { allowGmailSend: true, allowDestructiveGmailClean: true },
}

const STANDARD_ALLOWED = new Set<string>([
  'inbox.clean',
  'inbox.read',
  'inbox.classify',
  'inbox.archive',
  'gmail.read',
  'gmail.clean',
  'gmail.send',
  'email.draft',
  'email.draft_reply',
  'task.create',
  'task.schedule_block',
  'calendar.create_event',
  'calendar.update_event',
  'email.reply',
  'email.send',
])

export function requiredConfirmation(risk: AutomationStep['risk']): boolean {
  if (risk === 'LOW') return false
  return true
}

export function validateStepsForTier(
  steps: AutomationStep[],
  tier: 'standard_user' | 'power_user',
  productTier: ProductTier = 'free',
) {
  const errors: string[] = []
  const planPolicy = PLAN_POLICY[productTier]

  steps.forEach((step, idx) => {
    const allowedActions = Array.isArray(step.payload?.allowed_actions)
      ? step.payload.allowed_actions.map((value) => String(value))
      : []
    const gmailDestructive =
      step.contract === 'gmail.clean' &&
      (allowedActions.includes('trash') || allowedActions.includes('delete'))

    if (tier === 'standard_user' && !STANDARD_ALLOWED.has(step.contract)) {
      errors.push(`Step ${idx + 1}: contract ${step.contract} is not allowed for standard users`)
    }

    if (step.contract === 'email.send' && step.risk !== 'HIGH') {
      errors.push(`Step ${idx + 1}: email.send must be HIGH risk`)
    }

    if (step.contract === 'email.reply' && step.risk !== 'HIGH') {
      errors.push(`Step ${idx + 1}: email.reply must be HIGH risk`)
    }

    if (step.contract === 'email.draft' && step.risk !== 'LOW') {
      errors.push(`Step ${idx + 1}: email.draft must be LOW risk`)
    }

    if (step.contract === 'inbox.read' && step.risk !== 'LOW') {
      errors.push(`Step ${idx + 1}: inbox.read must be LOW risk`)
    }

    if (step.contract === 'gmail.read' && step.risk !== 'LOW') {
      errors.push(`Step ${idx + 1}: gmail.read must be LOW risk`)
    }

    if (step.contract === 'gmail.send' && step.risk !== 'HIGH') {
      errors.push(`Step ${idx + 1}: gmail.send must be HIGH risk`)
    }
    if (step.contract === 'gmail.send' && !planPolicy.allowGmailSend) {
      errors.push(`Step ${idx + 1}: gmail.send is not available on the ${productTier} plan`)
    }

    if (step.contract === 'gmail.clean') {
      if (gmailDestructive && step.risk !== 'HIGH') {
        errors.push(`Step ${idx + 1}: gmail.clean with trash/delete actions must be HIGH risk`)
      }
      if (!gmailDestructive && step.risk !== 'LOW') {
        errors.push(`Step ${idx + 1}: gmail.clean with archive/read actions must be LOW risk`)
      }
      if (gmailDestructive && !step.confirm) {
        errors.push(`Step ${idx + 1}: gmail.clean destructive actions must require confirmation`)
      }
      if (gmailDestructive && !planPolicy.allowDestructiveGmailClean) {
        errors.push(`Step ${idx + 1}: destructive gmail.clean is not available on the ${productTier} plan`)
      }
    }

    if (step.contract === 'inbox.archive' && step.risk !== 'MED') {
      errors.push(`Step ${idx + 1}: inbox.archive must be MED risk`)
    }

    if (step.contract === 'inbox.delete' && step.risk !== 'IRREVERSIBLE') {
      errors.push(`Step ${idx + 1}: inbox.delete must be IRREVERSIBLE risk`)
    }

    if (step.contract === 'task.schedule_block' && step.risk !== 'MED') {
      errors.push(`Step ${idx + 1}: task.schedule_block must be MED risk`)
    }

    if (step.contract === 'task.create' && step.risk !== 'LOW') {
      errors.push(`Step ${idx + 1}: task.create must be LOW risk`)
    }

    if (tier === 'standard_user' && step.contract === 'inbox.delete') {
      errors.push(`Step ${idx + 1}: inbox.delete is only available to power users`)
    }

    if (step.risk === 'IRREVERSIBLE' && !step.confirm) {
      errors.push(`Step ${idx + 1}: IRREVERSIBLE actions must require confirmation`)
    }
  })

  return {
    valid: errors.length === 0,
    errors,
  }
}
