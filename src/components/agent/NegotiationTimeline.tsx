'use client'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { ArrowRight, Check, X, ArrowLeftRight, Send, Clock } from 'lucide-react'

type TimelineMessage = {
  id: string
  messageType: string
  fromAgentId: string
  createdAt: string
  payload: Record<string, unknown>
  status: string
}

const MESSAGE_TYPE_INFO: Record<string, { label: string; icon: React.ReactNode; color: string }> = {
  meeting_proposal: { label: 'Proposal', icon: <Send className="h-3 w-3" />, color: 'text-blue-500' },
  counter_proposal: { label: 'Counter', icon: <ArrowLeftRight className="h-3 w-3" />, color: 'text-amber-500' },
  accept: { label: 'Accepted', icon: <Check className="h-3 w-3" />, color: 'text-green-500' },
  decline: { label: 'Declined', icon: <X className="h-3 w-3" />, color: 'text-red-500' },
  cancel: { label: 'Cancelled', icon: <X className="h-3 w-3" />, color: 'text-gray-500' },
  availability_query: { label: 'Checking', icon: <Clock className="h-3 w-3" />, color: 'text-purple-500' },
  availability_response: { label: 'Available', icon: <ArrowRight className="h-3 w-3" />, color: 'text-purple-500' },
}

export function NegotiationTimeline({
  messages,
  myAgentId,
}: {
  messages: TimelineMessage[]
  myAgentId: string
}) {
  if (messages.length === 0) {
    return <p className="text-sm text-muted-foreground">No messages yet.</p>
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Negotiation Timeline</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          {messages.map((msg) => {
            const info = MESSAGE_TYPE_INFO[msg.messageType] ?? { label: msg.messageType, icon: null, color: 'text-gray-500' }
            const isMe = msg.fromAgentId === myAgentId

            return (
              <div key={msg.id} className={`flex gap-3 ${isMe ? '' : 'flex-row-reverse'}`}>
                <div className={`flex-1 ${isMe ? 'text-left' : 'text-right'}`}>
                  <div className="flex items-center gap-1 mb-0.5" style={{ justifyContent: isMe ? 'flex-start' : 'flex-end' }}>
                    <span className={info.color}>{info.icon}</span>
                    <Badge variant="outline" className="text-[10px]">{info.label}</Badge>
                    <span className="text-[10px] text-muted-foreground">
                      {new Date(msg.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {isMe ? 'You' : 'Their AI'}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
