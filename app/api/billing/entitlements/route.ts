import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import {
  getWeeklyFeatureUsageSummary,
  publicWeeklyUsageFeature,
} from '@/lib/billing/weeklyEntitlements'
import { isVideoSummariesEnabledOnServer } from '@/lib/videos/featureFlags'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'AUTH_REQUIRED' }, { status: 401 })
  }

  try {
    const summary = await getWeeklyFeatureUsageSummary(auth.supabase as any)
    return NextResponse.json({
      tier: summary[0]?.billingTier ?? 'free',
      entitlements: summary.map((row) => ({
        feature: publicWeeklyUsageFeature(row.feature),
        limit: row.limit,
        used: row.used,
        remaining: row.remaining,
        reset_at: row.resetAt,
      })),
      // The effective (runtime) flag, so clients follow FEATURE_VIDEO_SUMMARIES
      // without a rebuild (MTG-020).
      features: { videoSummaries: isVideoSummariesEnabledOnServer() },
    })
  } catch (error) {
    console.error('[billing.entitlements.error]', {
      userId: auth.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({
      error: 'Could not load weekly entitlements',
      code: 'ENTITLEMENTS_LOOKUP_FAILED',
    }, { status: 500 })
  }
}
