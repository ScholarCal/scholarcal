export function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  const header = request.headers.get('Authorization')
  const internalKey = request.headers.get('x-internal-api-key')

  if (secret && header === `Bearer ${secret}`) return true
  // pg_cron sends the key as a header rather than a bearer, matching how
  // reminders-dispatch is invoked.
  if (secret && internalKey === secret) return true

  const internal = process.env.INTERNAL_API_KEY
  if (internal && (internalKey === internal || header === `Bearer ${internal}`)) return true

  // A service-role caller is also allowed, so the sync can be run by hand.
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  return Boolean(serviceRoleKey && header === `Bearer ${serviceRoleKey}`)
}
