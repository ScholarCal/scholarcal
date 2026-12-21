import { NotesWorkspace } from '@/components/notes/NotesWorkspace'

export default async function NotesPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[]; study?: string | string[] }>
}) {
  const query = await searchParams
  const noteId = Array.isArray(query.id) ? query.id[0] : query.id
  // STD-006: study nudges link to /notes?study=due.
  const study = Array.isArray(query.study) ? query.study[0] : query.study
  return <NotesWorkspace initialNoteId={noteId} initialStudy={Boolean(study)} />
}
