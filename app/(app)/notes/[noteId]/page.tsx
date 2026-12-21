import { NotesWorkspace } from '@/components/notes/NotesWorkspace'

export default async function NotePage({ params }: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await params
  return <NotesWorkspace initialNoteId={noteId} />
}

