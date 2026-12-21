import React from 'react'
import Link from 'next/link'

/**
 * One-line Google data-use disclosure (SEC-008) in the marketing footer, the
 * way most Google-integrated SaaS sites do it, including the no-imagery (no AI
 * NCII) statement Google's review asks for. The hero states the app name and
 * purpose in server-rendered HTML; per-scope detail lives in the privacy policy
 * (/privacy#google-user-data).
 */
export const APP_NAME = 'ScholarCal'

export function AppPurpose() {
  return (
    <p id="google-data-notice" className="text-xs text-[#7E899C]">
      {APP_NAME}&apos;s use of Google data adheres to the{' '}
      <a
        href="https://developers.google.com/terms/api-services-user-data-policy"
        target="_blank"
        rel="noopener noreferrer"
        className="underline hover:text-white"
      >
        Google API Services User Data Policy
      </a>
      , including Limited Use, and is never used to train AI models or to generate images of
      people.{' '}
      <Link href="/privacy#google-user-data" className="underline hover:text-white">
        Learn more
      </Link>
    </p>
  )
}
