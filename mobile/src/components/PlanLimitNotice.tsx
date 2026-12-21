import { Clock3, Sparkles, X } from 'lucide-react'

import {
  formatUsageReset,
  recommendedPlanName,
  usageFeatureLabel,
  type UsageLimitPayload,
} from '../../../lib/billing/usageLimit'

export function PlanLimitNotice({ limit, onDismiss, onViewPlans }: { limit: UsageLimitPayload; onDismiss: () => void; onViewPlans: () => void }) {
  const feature = usageFeatureLabel(limit.feature)
  const percentage = limit.limit > 0 ? Math.min(100, Math.round((limit.used / limit.limit) * 100)) : 100
  const planName = recommendedPlanName(limit.recommended_plan)

  return <section className="plan-limit-card" aria-live="polite">
    <button className="plan-limit-dismiss" type="button" aria-label="Dismiss usage limit notice" onClick={onDismiss}><X /></button>
    <div className="plan-limit-heading"><span><Sparkles /></span><div><strong>Weekly {feature} limit reached</strong><p>You used {limit.used} of {limit.limit} this week. Existing work stays available to read and edit.</p></div></div>
    <div className="plan-limit-progress" role="progressbar" aria-label={`${limit.used} of ${limit.limit} ${feature} used`} aria-valuemin={0} aria-valuemax={limit.limit} aria-valuenow={Math.min(limit.used, limit.limit)}><span style={{ width: `${percentage}%` }} /></div>
    <small className="plan-limit-reset"><Clock3 /> Resets {formatUsageReset(limit.reset_at)}</small>
    {!planName
      ? <p className="plan-limit-storekit">You are already on the highest plan. Your allowance will reset automatically this week.</p>
      : <button className="button primary plan-limit-upgrade" type="button" onClick={onViewPlans}>View {planName} plans</button>}
  </section>
}
