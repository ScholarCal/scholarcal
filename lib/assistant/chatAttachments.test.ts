import { describe, expect, it } from 'vitest'
import {
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_ATTACHMENT_BYTES,
  formatChatAttachmentSize,
  validateChatAttachments,
} from './chatAttachments'

describe('assistant chat attachments', () => {
  it('accepts supported schedule and document files without duplicating them', () => {
    const pdf = new File(['pdf'], 'schedule.pdf', { type: 'application/pdf', lastModified: 1 })
    const calendar = new File(['BEGIN:VCALENDAR'], 'classes.ics', { type: 'text/calendar', lastModified: 2 })
    const result = validateChatAttachments([pdf], [pdf, calendar])

    expect(result.error).toBeNull()
    expect(result.files).toEqual([pdf, calendar])
  })

  it('rejects unsupported and oversized files', () => {
    const executable = new File(['bad'], 'program.exe', { type: 'application/octet-stream' })
    expect(validateChatAttachments([], [executable]).error).toContain('not a supported')

    const oversized = new File([new Uint8Array(MAX_CHAT_ATTACHMENT_BYTES + 1)], 'large.pdf', { type: 'application/pdf' })
    expect(validateChatAttachments([], [oversized]).error).toContain('larger than 8 MB')
  })

  it('enforces the five-file cap and formats sizes for the attachment chips', () => {
    const files = Array.from({ length: MAX_CHAT_ATTACHMENTS + 1 }, (_, index) => (
      new File(['a'], `${index}.txt`, { type: 'text/plain', lastModified: index })
    ))
    const result = validateChatAttachments([], files)
    expect(result.files).toHaveLength(MAX_CHAT_ATTACHMENTS)
    expect(result.error).toContain(`up to ${MAX_CHAT_ATTACHMENTS}`)
    expect(formatChatAttachmentSize(1536)).toBe('2 KB')
  })
})
