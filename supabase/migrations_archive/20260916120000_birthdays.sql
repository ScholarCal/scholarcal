/*
  # Birthdays on the calendar

  Three pieces:
  - the account owner's own birthday, and whether their ScholarCal contacts may
    see it (opt out, not opt in — sharing is what makes a friend's birthday show
    up on your calendar);
  - a birthday on an address-book contact, for people who are not ScholarCal
    users or who have not shared theirs;
  - `contact_birthdays()`, which returns the birthdays of accepted connections
    who are sharing. It is SECURITY DEFINER because a user cannot read another
    user's settings row, and it deliberately returns nothing else about them.

  Occurrences are generated per view window (lib/calendar/birthdayEvents.ts),
  so no event rows are stored and correcting a date never leaves stale copies.
*/

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS birthday DATE,
  ADD COLUMN IF NOT EXISTS share_birthday_with_contacts BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN public.user_settings.birthday IS
  'The account owner''s birthday. Year 0001 means day and month only (no age shown).';
COMMENT ON COLUMN public.user_settings.share_birthday_with_contacts IS
  'When true, accepted ScholarCal contacts see this birthday on their calendar.';

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS birthday DATE;

COMMENT ON COLUMN public.contacts.birthday IS
  'Birthday the owner recorded for this contact, shown on the owner''s calendar only.';

/*
  Accepted connections, in either direction, who are sharing their birthday.
  Returns only a display name and the date — never the other person's settings,
  email, or user id beyond what the caller already has in their own contacts.
*/
CREATE OR REPLACE FUNCTION public.contact_birthdays()
RETURNS TABLE (contact_user_id uuid, name text, birthday date)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT
    other.user_id AS contact_user_id,
    other.display_name AS name,
    settings.birthday
  FROM (
    SELECT
      CASE WHEN r.requester_user_id = auth.uid() THEN r.recipient_user_id ELSE r.requester_user_id END AS user_id,
      CASE WHEN r.requester_user_id = auth.uid() THEN r.recipient_name ELSE r.requester_name END AS display_name
    FROM public.contact_connection_requests r
    WHERE r.status = 'accepted'
      AND (r.requester_user_id = auth.uid() OR r.recipient_user_id = auth.uid())
  ) AS other
  JOIN public.user_settings settings ON settings.user_id = other.user_id
  WHERE settings.birthday IS NOT NULL
    AND settings.share_birthday_with_contacts
$$;

REVOKE ALL ON FUNCTION public.contact_birthdays() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.contact_birthdays() TO authenticated;
