export const MAX_CHAT_ATTACHMENTS = 5
export const MAX_CHAT_ATTACHMENT_BYTES = 8 * 1024 * 1024

export const CHAT_ATTACHMENT_ACCEPT = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/csv',
  'text/calendar',
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.txt',
  '.csv',
  '.ics',
].join(',')

const MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/csv',
  'text/calendar',
])

const EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'txt', 'csv', 'ics'])

export function isSupportedChatAttachment(file: Pick<File, 'name' | 'type'>): boolean {
  if (MIME_TYPES.has(file.type.toLowerCase())) return true
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  return EXTENSIONS.has(extension)
}

export function validateChatAttachments(
  existing: File[],
  incoming: File[],
): { files: File[]; error: string | null } {
  const accepted = [...existing]
  for (const file of incoming) {
    if (accepted.length >= MAX_CHAT_ATTACHMENTS) {
      return { files: accepted, error: `You can attach up to ${MAX_CHAT_ATTACHMENTS} files at once.` }
    }
    if (!isSupportedChatAttachment(file)) {
      return { files: accepted, error: `${file.name} is not a supported PDF, image, text, CSV, or calendar file.` }
    }
    if (file.size > MAX_CHAT_ATTACHMENT_BYTES) {
      return { files: accepted, error: `${file.name} is larger than 8 MB.` }
    }
    const duplicate = accepted.some((candidate) => (
      candidate.name === file.name && candidate.size === file.size && candidate.lastModified === file.lastModified
    ))
    if (!duplicate) accepted.push(file)
  }
  return { files: accepted, error: null }
}

export function formatChatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
