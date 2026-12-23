import { NextResponse } from 'next/server'
import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import {
  extractAssistantAttachmentContext,
  type AssistantAttachmentSource,
} from '@/lib/assistant/attachmentExtraction'
import {
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_ATTACHMENT_BYTES,
  isSupportedChatAttachment,
} from '@/lib/assistant/chatAttachments'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function inferredMimeType(file: File): string {
  if (file.type) return file.type.toLowerCase()
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension === 'pdf') return 'application/pdf'
  if (extension === 'png') return 'image/png'
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg'
  if (extension === 'webp') return 'image/webp'
  if (extension === 'csv') return 'text/csv'
  if (extension === 'ics') return 'text/calendar'
  return 'text/plain'
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request, { apiKeyScope: 'agent:write' })
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const aiDenied = await aiPermissionGate(auth.user.id)
  if (aiDenied) return aiDenied

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return NextResponse.json({ error: 'The attachments could not be read.' }, { status: 400 })
  }

  const files = form.getAll('files').filter((value): value is File => value instanceof File)
  if (files.length === 0) {
    return NextResponse.json({ error: 'Choose at least one file to attach.' }, { status: 400 })
  }
  if (files.length > MAX_CHAT_ATTACHMENTS) {
    return NextResponse.json({ error: `You can attach up to ${MAX_CHAT_ATTACHMENTS} files at once.` }, { status: 400 })
  }

  const sources: AssistantAttachmentSource[] = []
  const attachments: Array<{ filename: string; mime_type: string; size: number }> = []
  for (const file of files) {
    if (!isSupportedChatAttachment(file)) {
      return NextResponse.json({ error: `${file.name} is not a supported PDF, image, text, CSV, or calendar file.` }, { status: 415 })
    }
    if (file.size > MAX_CHAT_ATTACHMENT_BYTES) {
      return NextResponse.json({ error: `${file.name} is larger than 8 MB.` }, { status: 413 })
    }

    const mimeType = inferredMimeType(file)
    const bytes = Buffer.from(await file.arrayBuffer())
    attachments.push({ filename: file.name, mime_type: mimeType, size: bytes.byteLength })
    if (mimeType.startsWith('image/')) {
      sources.push({ kind: 'image', mimeType, base64: bytes.toString('base64'), filename: file.name })
    } else if (mimeType === 'application/pdf') {
      sources.push({ kind: 'pdf', mimeType: 'application/pdf', base64: bytes.toString('base64'), filename: file.name })
    } else {
      sources.push({ kind: 'text', mimeType, text: bytes.toString('utf8').slice(0, 80_000), filename: file.name })
    }
  }

  try {
    const attachmentContext = await extractAssistantAttachmentContext(sources)
    return NextResponse.json({ attachment_context: attachmentContext, attachments })
  } catch (error) {
    console.warn('[assistant.attachments]', {
      category: 'attachment_extraction_failed',
      fileCount: files.length,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({
      error: 'I could not read that attachment. Try a clearer PDF, image, text, CSV, or calendar file.',
      code: 'ATTACHMENT_EXTRACTION_FAILED',
    }, { status: 502 })
  }
}
