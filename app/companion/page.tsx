'use client'

import { useAuth } from '@/providers/AuthProvider'
import { RecordingProvider } from '@/components/meetings/RecordingProvider'
import { DesktopCompanion } from '@/components/meetings/DesktopCompanion'

export default function CompanionPage() {
  const { user } = useAuth()
  return <main className="flex h-screen flex-col overflow-y-auto bg-background text-foreground">
    {user ? <RecordingProvider key={user.id}><DesktopCompanion userId={user.id} /></RecordingProvider>
      : <p className="p-4 text-sm text-muted-foreground">Connecting your account…</p>}
  </main>
}
