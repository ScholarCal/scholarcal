import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

// Stripe must be configured with https://scholarcal.com/api/billing/webhook.
// Keeping a second entitlement writer risks one webhook downgrading another
// provider's active subscription.
Deno.serve(() => Response.json({
  error: 'This legacy webhook endpoint is retired.',
  code: 'LEGACY_BILLING_ENDPOINT_RETIRED',
}, { status: 410 }))
