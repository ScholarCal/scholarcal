import { redirect } from 'next/navigation'

/**
 * Cryptocurrency checkout is not a recurring, cross-platform ScholarCal
 * subscription and is intentionally unavailable for the Free/Pro/Max launch.
 * Keep old bookmarks safe by returning people to the canonical plan page.
 */
export default function LegacyCryptoCheckoutPage() {
  redirect('/pricing')
}
