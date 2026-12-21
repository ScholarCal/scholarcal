'use client'

import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Send, Edit2, Trash2 } from 'lucide-react'

type DraftReply = {
  subject: string
  body: string
  to: string[]
  suggestedTone: string
}

export function EmailReplyCard({
  draft,
  messageId,
  onSend,
  onDiscard,
}: {
  draft: DraftReply
  messageId: string
  onSend?: (body: string) => void
  onDiscard?: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [body, setBody] = useState(draft.body)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)

  const handleSend = async () => {
    setSending(true)
    try {
      onSend?.(body)
      setSent(true)
    } finally {
      setSending(false)
    }
  }

  if (sent) {
    return (
      <Card className="border-green-200 bg-green-50/50 dark:bg-green-950/20">
        <CardContent className="py-3 px-4">
          <p className="text-sm text-green-600">Reply sent successfully.</p>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">
          Draft Reply — {draft.suggestedTone} tone
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          To: {draft.to.join(', ') || 'sender'} | {draft.subject}
        </p>
      </CardHeader>
      <CardContent className="space-y-2">
        {editing ? (
          <Textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={6}
            className="text-sm"
          />
        ) : (
          <p className="text-sm whitespace-pre-wrap bg-muted/50 rounded p-3">{body}</p>
        )}

        <div className="flex gap-2">
          <Button size="sm" onClick={handleSend} disabled={sending}>
            <Send className="h-3 w-3 mr-1" />
            {sending ? 'Sending...' : 'Send'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setEditing(!editing)}>
            <Edit2 className="h-3 w-3 mr-1" />
            {editing ? 'Preview' : 'Edit'}
          </Button>
          <Button size="sm" variant="ghost" onClick={onDiscard}>
            <Trash2 className="h-3 w-3 mr-1" />
            Discard
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
