import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

// Canonical checkout lives at POST /api/billing/checkout so return-URL
// validation, subscription deduplication, and the web session share one path.
Deno.serve(() => Response.json({
  error: 'This legacy checkout endpoint is retired. Use ScholarCal billing.',
  code: 'LEGACY_BILLING_ENDPOINT_RETIRED',
}, { status: 410 }))
