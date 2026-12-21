import type { BirthdayPerson } from './birthdayEvents'

/**
 * Who has a birthday worth drawing on this user's calendar.
 *
 * Three sources, in order of authority:
 *  1. the account owner's own birthday;
 *  2. accepted ScholarCal contacts who share theirs (via the SECURITY DEFINER
 *     `contact_birthdays()`, since one user cannot read another's settings);
 *  3. dates the owner typed onto an address-book contact, for people who are
 *     not on ScholarCal or have not shared.
 *
 * A shared birthday wins over a typed one for the same person, so correcting it
 * on their own account is what shows, rather than a stale copy in your contacts.
 */

type MinimalClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: unknown) => Promise<{ data: unknown; error: unknown }>
    }
  }
  rpc: (name: string) => Promise<{ data: unknown; error: unknown }>
}

type ContactRow = { id?: unknown; name?: unknown; birthday?: unknown }
type SharedRow = { contact_user_id?: unknown; name?: unknown; birthday?: unknown }

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export async function loadBirthdayPeople(
  supabase: MinimalClient,
  userId: string,
  ownerSettings: { birthday?: unknown } | undefined,
): Promise<BirthdayPerson[]> {
  const people: BirthdayPerson[] = []

  const ownBirthday = text(ownerSettings?.birthday)
  if (ownBirthday) people.push({ key: userId, name: 'You', birthday: ownBirthday, self: true })

  // Never let a birthday lookup take the calendar down with it. Wrapped in
  // Promise.resolve first: Supabase query builders are thenables without a
  // `.catch`, so calling `.catch` on one throws and skips the whole merge.
  const settle = async (query: unknown): Promise<{ data: unknown }> => {
    try {
      return (await Promise.resolve(query as Promise<{ data: unknown }>)) ?? { data: null }
    } catch {
      return { data: null }
    }
  }

  const [shared, contacts] = await Promise.all([
    settle(supabase.rpc('contact_birthdays')),
    settle(supabase.from('contacts').select('id, name, birthday').eq('user_id', userId)),
  ])

  const claimedNames = new Set<string>()
  for (const row of (Array.isArray(shared.data) ? shared.data : []) as SharedRow[]) {
    const birthday = text(row.birthday)
    const name = text(row.name)
    const key = text(row.contact_user_id)
    if (!birthday || !key) continue
    people.push({ key: `user:${key}`, name: name ?? 'A contact', birthday })
    if (name) claimedNames.add(name.toLowerCase())
  }

  for (const row of (Array.isArray(contacts.data) ? contacts.data : []) as ContactRow[]) {
    const birthday = text(row.birthday)
    const name = text(row.name)
    const key = text(row.id)
    if (!birthday || !key) continue
    if (name && claimedNames.has(name.toLowerCase())) continue
    people.push({ key: `contact:${key}`, name: name ?? 'A contact', birthday })
  }

  return people
}
