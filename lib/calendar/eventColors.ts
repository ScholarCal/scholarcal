/**
 * Where every event colour comes from.
 *
 * Two people sharing a calendar need to tell their events apart at a glance, and
 * one person with six courses needs to tell those apart too. Those are different
 * questions, so this module answers them with different mechanisms:
 *
 *   who owns it  → a hue *family* (blue vs pink), assigned by roster position so
 *                  two members can never collide while families remain
 *   which course → a *shade* within that family, derived from the course key
 *
 * The result reads as "Ethan's classes are the blue ones, and that darker blue is
 * Chemistry" rather than as fourteen unrelated colours.
 *
 * This lives in the root `lib/` and imports nothing, because the Capacitor client
 * under `mobile/` consumes it and cannot import from `src/` — same arrangement as
 * `lib/calendarEventDays.ts` and `lib/monthScroll.ts`.
 */

export type ColorFamily = {
  id: string
  label: string
  /** HSL hue, 0-360. */
  hue: number
  /** HSL saturation percentage at full strength. */
  saturation: number
}

/**
 * Ordered so the first few entries are as far apart on the wheel as possible —
 * most shared calendars have two or three members, and those are the ones that
 * must never look similar. Later entries fill in the gaps.
 */
export const MEMBER_COLOR_FAMILIES: readonly ColorFamily[] = [
  { id: 'blue', label: 'Blue', hue: 217, saturation: 88 },
  { id: 'pink', label: 'Pink', hue: 330, saturation: 78 },
  { id: 'amber', label: 'Amber', hue: 45, saturation: 90 },
  { id: 'teal', label: 'Teal', hue: 173, saturation: 72 },
  { id: 'violet', label: 'Violet', hue: 275, saturation: 76 },
  { id: 'orange', label: 'Orange', hue: 20, saturation: 88 },
  { id: 'lime', label: 'Lime', hue: 95, saturation: 68 },
  { id: 'cyan', label: 'Cyan', hue: 195, saturation: 84 },
] as const

/**
 * Shades within one family.
 *
 * Lightness alone is too subtle to separate classes at chip size, so each step
 * also nudges hue and drops saturation. The order is deliberately not monotonic:
 * consecutive indices are far apart perceptually, so the two courses most likely
 * to sit next to each other in a list are the two easiest to tell apart.
 *
 * Twelve steps rather than a handful because a hash into a small space collides
 * far more often than intuition suggests — six slots and four courses is a 72%
 * chance that two of them match.
 */
const SHADE_STEPS = [
  { hueShift: 0, lightness: 46, saturationScale: 1 },
  { hueShift: 15, lightness: 66, saturationScale: 0.8 },
  { hueShift: -14, lightness: 34, saturationScale: 1 },
  { hueShift: 8, lightness: 56, saturationScale: 0.62 },
  { hueShift: -8, lightness: 40, saturationScale: 0.88 },
  { hueShift: 19, lightness: 72, saturationScale: 0.68 },
  { hueShift: -19, lightness: 50, saturationScale: 0.74 },
  { hueShift: 4, lightness: 30, saturationScale: 0.9 },
  { hueShift: 11, lightness: 60, saturationScale: 1 },
  { hueShift: -11, lightness: 68, saturationScale: 0.58 },
  { hueShift: 22, lightness: 43, saturationScale: 0.7 },
  { hueShift: -4, lightness: 76, saturationScale: 0.72 },
] as const

/** How many visually distinct shades one family can carry. */
export const SHADES_PER_FAMILY = SHADE_STEPS.length

/**
 * The flat palette, for events that belong to neither a member nor a course
 * (holidays, provider calendars, anything ungrouped). Moved here verbatim from
 * the copy that used to live in the unified events route; a second, shorter copy
 * in the schedule importer meant the same key produced different colours
 * depending on which code path computed it.
 */
const FLAT_PALETTE = [
  '#2563eb', '#7c3aed', '#059669', '#d97706', '#db2777',
  '#0891b2', '#65a30d', '#e11d48', '#0d9488', '#8b5cf6',
  '#ea580c', '#4f46e5', '#16a34a', '#ca8a04',
] as const

/** djb2-ish, matching the hash the previous implementations used. */
function hashKey(key: string): number {
  let hash = 0
  for (let index = 0; index < key.length; index++) {
    hash = ((hash << 5) - hash) + key.charCodeAt(index)
  }
  return Math.abs(hash)
}

/** Always 6-digit lowercase hex — see `toHex` note below. */
function hslToHex(hue: number, saturation: number, lightness: number): string {
  const h = ((hue % 360) + 360) % 360
  const s = Math.min(100, Math.max(0, saturation)) / 100
  const l = Math.min(100, Math.max(0, lightness)) / 100

  const chroma = (1 - Math.abs(2 * l - 1)) * s
  const secondary = chroma * (1 - Math.abs(((h / 60) % 2) - 1))
  const match = l - chroma / 2

  const [r, g, b] = (
    h < 60 ? [chroma, secondary, 0]
      : h < 120 ? [secondary, chroma, 0]
        : h < 180 ? [0, chroma, secondary]
          : h < 240 ? [0, secondary, chroma]
            : h < 300 ? [secondary, 0, chroma]
              : [chroma, 0, secondary]
  )

  // Six digits, never three or eight. The web views build translucency by
  // concatenating an alpha suffix onto this string (`${color}30`), which produces
  // a valid colour only for the 6-digit form — a shorter or longer value renders
  // as something else entirely rather than erroring.
  const toHex = (value: number) =>
    Math.round((value + match) * 255).toString(16).padStart(2, '0')

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

/**
 * The hue family for one member of a shared calendar.
 *
 * Prefers position in the sorted roster over hashing the id: hashing can put two
 * members on the same family, which is the exact complaint this module exists to
 * fix. Sorting makes the assignment stable no matter what order the roster
 * arrives in. Hashing is only the fallback for when the roster isn't available
 * (a personal calendar, or a member list we failed to load) — there, a wrong-ish
 * colour is much better than no colour.
 */
export function memberColorFamily(
  userId: string,
  memberIds?: readonly string[],
): ColorFamily {
  if (memberIds && memberIds.length > 0) {
    const roster = [...new Set(memberIds)].sort()
    const position = roster.indexOf(userId)
    if (position >= 0) return MEMBER_COLOR_FAMILIES[position % MEMBER_COLOR_FAMILIES.length]
  }
  return MEMBER_COLOR_FAMILIES[hashKey(userId) % MEMBER_COLOR_FAMILIES.length]
}

function shadeAt(family: ColorFamily, index: number): string {
  const step = SHADE_STEPS[((index % SHADE_STEPS.length) + SHADE_STEPS.length) % SHADE_STEPS.length]
  return hslToHex(
    family.hue + step.hueShift,
    family.saturation * step.saturationScale,
    step.lightness,
  )
}

/**
 * A shade of `family` for the course at `index` in the owner's course list.
 *
 * This is the path to prefer. Given a stable, window-independent ordering of the
 * owner's courses it guarantees no two of them share a shade, which hashing
 * cannot. The caller owns that ordering precisely because it must not come from
 * the events currently on screen — the calendar loads a window at a time, and a
 * shade derived from "the courses visible this month" would change as you paged.
 */
export function shadeForCourseIndex(family: ColorFamily, index: number): string {
  return shadeAt(family, index)
}

/**
 * A shade of `family` for one course, without a known ordering.
 *
 * The fallback for when the owner's course list isn't available. Stable for a
 * given key, but two courses can land on the same shade; prefer
 * `shadeForCourseIndex` wherever the list can be enumerated.
 */
export function shadeForCourse(family: ColorFamily, courseKey: string): string {
  return shadeAt(family, hashKey(courseKey))
}

/**
 * Position of `courseKey` in a stable ordering of `courseKeys`.
 *
 * Sorted rather than taken as given so the answer does not depend on the order
 * the caller happened to collect them in. Returns -1 when the key is absent, so
 * the caller can fall back to hashing.
 */
export function courseIndexIn(courseKey: string, courseKeys: readonly string[]): number {
  return [...new Set(courseKeys)].sort().indexOf(courseKey)
}

/** The base colour of a family, for legends and member swatches. */
export function familyBaseColor(family: ColorFamily): string {
  return shadeAt(family, 0)
}

/**
 * The derived colour for an event: whose it is, then which course.
 *
 * With no course key the member still gets their family's base colour, so a
 * one-off event on a shared calendar is still visibly theirs. Pass `courseKeys`
 * — the owner's full course list, not the visible window — to get the
 * guaranteed-distinct ordering instead of the hash fallback.
 */
export function derivedEventColor(input: {
  userId: string
  courseKey?: string | null
  memberIds?: readonly string[]
  courseKeys?: readonly string[]
}): string {
  const family = memberColorFamily(input.userId, input.memberIds)
  const courseKey = input.courseKey?.trim()
  if (!courseKey) return familyBaseColor(family)

  if (input.courseKeys && input.courseKeys.length > 0) {
    const index = courseIndexIn(courseKey, input.courseKeys)
    if (index >= 0) return shadeForCourseIndex(family, index)
  }
  return shadeForCourse(family, courseKey)
}

/**
 * The course an event belongs to, inferred from its title.
 *
 * Events imported from a schedule upload are local rows with no course code —
 * the only clue is the title. Pulling the code out of it groups "MATH 221
 * Lecture" and "MATH 221 Discussion" into one course, which is what a person
 * means by "my Math class"; the old behaviour hashed the whole title and gave
 * them unrelated colours.
 *
 * Returns null when the title carries no recognisable code, so the caller can
 * fall back rather than inventing a course out of an arbitrary title.
 */
export function courseKeyFromTitle(title: string | null | undefined): string | null {
  if (!title) return null
  // Two to four letters, optional separator, three or four digits, optional
  // trailing section letter: BSC1010, MAC 2311, CHM-1045L, MATH 221.
  const match = title.trim().match(/^([A-Za-z]{2,4})\s*[-_]?\s*(\d{3,4})([A-Za-z])?\b/)
  if (!match) return null
  const [, subject, number, section] = match
  return `${subject.toUpperCase()}${number}${(section ?? '').toUpperCase()}`
}

/** Stable colour for anything with no member and no course. */
export function stableColorForGroup(key: string): string {
  return FLAT_PALETTE[hashKey(key) % FLAT_PALETTE.length]
}

/** Only a 6-digit hex is safe for the alpha-suffix trick the web views use. */
export function isRenderableHex(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())
}
