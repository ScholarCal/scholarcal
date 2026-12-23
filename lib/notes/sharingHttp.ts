import { NextResponse } from 'next/server'
import { OrgTagError } from './orgTags'
import { NoteSharingError } from './sharing'

/** HTTP shape for sharing / org-tag errors, or null when the error is something else. */
export function sharingErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof NoteSharingError || error instanceof OrgTagError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
  }
  return null
}
