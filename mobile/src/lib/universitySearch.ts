/**
 * Finding a school's Canvas address from its name.
 *
 * Onboarding asked for "canvas.your-school.edu", which almost nobody knows off
 * the top of their head — people know the name of the place they attend. This
 * turns "florida at" into Florida Atlantic and its Canvas host.
 *
 * The list is a starting set of large US institutions, not a registry. Anything
 * not here can still be typed directly, and a suggestion is always editable,
 * because Canvas hosting genuinely varies: most schools use
 * `canvas.<their-domain>`, a good number use `<slug>.instructure.com`, and a
 * few use something else entirely. Guessing silently would be worse than
 * letting someone correct it.
 */

export type University = {
  name: string
  /** Canvas host, without a scheme. */
  canvas: string
  /** Common shorthand people actually type: "FAU", "UCF", "Mich". */
  aliases?: string[]
}

export const UNIVERSITIES: readonly University[] = [
  { name: 'Florida Atlantic University', canvas: 'canvas.fau.edu', aliases: ['FAU'] },
  { name: 'Florida International University', canvas: 'fiu.instructure.com', aliases: ['FIU'] },
  { name: 'Florida State University', canvas: 'canvas.fsu.edu', aliases: ['FSU'] },
  { name: 'University of Florida', canvas: 'ufl.instructure.com', aliases: ['UF'] },
  { name: 'University of Central Florida', canvas: 'webcourses.ucf.edu', aliases: ['UCF'] },
  { name: 'University of South Florida', canvas: 'usflearn.instructure.com', aliases: ['USF'] },
  { name: 'Miami Dade College', canvas: 'mdc.instructure.com', aliases: ['MDC'] },
  { name: 'University of Miami', canvas: 'courses.miami.edu', aliases: ['UM', 'Miami'] },
  { name: 'Arizona State University', canvas: 'canvas.asu.edu', aliases: ['ASU'] },
  { name: 'Auburn University', canvas: 'auburn.instructure.com' },
  { name: 'Boston University', canvas: 'learn.bu.edu', aliases: ['BU'] },
  { name: 'Brigham Young University', canvas: 'byu.instructure.com', aliases: ['BYU'] },
  { name: 'Clemson University', canvas: 'clemson.instructure.com' },
  { name: 'Colorado State University', canvas: 'colostate.instructure.com', aliases: ['CSU'] },
  { name: 'Cornell University', canvas: 'canvas.cornell.edu' },
  { name: 'Dartmouth College', canvas: 'canvas.dartmouth.edu' },
  { name: 'Duke University', canvas: 'canvas.duke.edu' },
  { name: 'Emory University', canvas: 'canvas.emory.edu' },
  { name: 'Georgia Institute of Technology', canvas: 'gatech.instructure.com', aliases: ['Georgia Tech', 'GT'] },
  { name: 'Georgia State University', canvas: 'gastate.view.usg.edu', aliases: ['GSU'] },
  { name: 'Harvard University', canvas: 'canvas.harvard.edu' },
  { name: 'Indiana University', canvas: 'iu.instructure.com', aliases: ['IU'] },
  { name: 'Johns Hopkins University', canvas: 'jhu.instructure.com', aliases: ['JHU'] },
  { name: 'Louisiana State University', canvas: 'lsu.instructure.com', aliases: ['LSU'] },
  { name: 'Michigan State University', canvas: 'michiganstate.instructure.com', aliases: ['MSU'] },
  { name: 'New York University', canvas: 'brightspace.nyu.edu', aliases: ['NYU'] },
  { name: 'North Carolina State University', canvas: 'canvas.ncsu.edu', aliases: ['NC State'] },
  { name: 'Northeastern University', canvas: 'northeastern.instructure.com' },
  { name: 'Northwestern University', canvas: 'canvas.northwestern.edu' },
  { name: 'Ohio State University', canvas: 'osu.instructure.com', aliases: ['OSU'] },
  { name: 'Pennsylvania State University', canvas: 'psu.instructure.com', aliases: ['Penn State'] },
  { name: 'Purdue University', canvas: 'purdue.brightspace.com' },
  { name: 'Rutgers University', canvas: 'rutgers.instructure.com' },
  { name: 'Stanford University', canvas: 'canvas.stanford.edu' },
  { name: 'Syracuse University', canvas: 'answers.syr.edu' },
  { name: 'Temple University', canvas: 'templeu.instructure.com' },
  { name: 'Texas A&M University', canvas: 'canvas.tamu.edu', aliases: ['TAMU', 'A&M'] },
  { name: 'University of Alabama', canvas: 'ua.instructure.com' },
  { name: 'University of Arizona', canvas: 'arizona.instructure.com' },
  { name: 'University of California, Berkeley', canvas: 'bcourses.berkeley.edu', aliases: ['Berkeley', 'Cal'] },
  { name: 'University of California, Davis', canvas: 'canvas.ucdavis.edu', aliases: ['UC Davis'] },
  { name: 'University of California, Irvine', canvas: 'canvas.eee.uci.edu', aliases: ['UCI'] },
  { name: 'University of California, Los Angeles', canvas: 'bruinlearn.ucla.edu', aliases: ['UCLA'] },
  { name: 'University of California, San Diego', canvas: 'canvas.ucsd.edu', aliases: ['UCSD'] },
  { name: 'University of Colorado Boulder', canvas: 'canvas.colorado.edu', aliases: ['CU Boulder'] },
  { name: 'University of Georgia', canvas: 'uga.view.usg.edu', aliases: ['UGA'] },
  { name: 'University of Houston', canvas: 'uh.instructure.com', aliases: ['UH'] },
  { name: 'University of Illinois Urbana-Champaign', canvas: 'canvas.illinois.edu', aliases: ['UIUC'] },
  { name: 'University of Iowa', canvas: 'uiowa.instructure.com' },
  { name: 'University of Kansas', canvas: 'canvas.ku.edu', aliases: ['KU'] },
  { name: 'University of Kentucky', canvas: 'uk.instructure.com', aliases: ['UK'] },
  { name: 'University of Maryland', canvas: 'umd.instructure.com', aliases: ['UMD'] },
  { name: 'University of Michigan', canvas: 'umich.instructure.com', aliases: ['UMich'] },
  { name: 'University of Minnesota', canvas: 'canvas.umn.edu', aliases: ['UMN'] },
  { name: 'University of Missouri', canvas: 'umsystem.instructure.com', aliases: ['Mizzou'] },
  { name: 'University of Nebraska-Lincoln', canvas: 'canvas.unl.edu', aliases: ['UNL'] },
  { name: 'University of Nevada, Las Vegas', canvas: 'unlv.instructure.com', aliases: ['UNLV'] },
  { name: 'University of North Carolina at Chapel Hill', canvas: 'uncch.instructure.com', aliases: ['UNC'] },
  { name: 'University of Oklahoma', canvas: 'canvas.ou.edu', aliases: ['OU'] },
  { name: 'University of Oregon', canvas: 'canvas.uoregon.edu' },
  { name: 'University of Pennsylvania', canvas: 'canvas.upenn.edu', aliases: ['Penn', 'UPenn'] },
  { name: 'University of Pittsburgh', canvas: 'canvas.pitt.edu', aliases: ['Pitt'] },
  { name: 'University of Southern California', canvas: 'courses.uscden.net', aliases: ['USC'] },
  { name: 'University of Tennessee', canvas: 'utk.instructure.com', aliases: ['UT'] },
  { name: 'University of Texas at Austin', canvas: 'utexas.instructure.com', aliases: ['UT Austin'] },
  { name: 'University of Utah', canvas: 'utah.instructure.com' },
  { name: 'University of Virginia', canvas: 'canvas.its.virginia.edu', aliases: ['UVA'] },
  { name: 'University of Washington', canvas: 'canvas.uw.edu', aliases: ['UW'] },
  { name: 'University of Wisconsin-Madison', canvas: 'canvas.wisc.edu', aliases: ['UW Madison'] },
  { name: 'Vanderbilt University', canvas: 'brightspace.vanderbilt.edu' },
  { name: 'Virginia Tech', canvas: 'canvas.vt.edu', aliases: ['VT'] },
  { name: 'Yale University', canvas: 'yale.instructure.com' },

  // Outside the US. Canvas is widely used across Australia, the Nordics and
  // parts of Europe and Asia; these follow each institution's published host.
  { name: 'University of Melbourne', canvas: 'canvas.lms.unimelb.edu.au', aliases: ['Unimelb'] },
  { name: 'University of Sydney', canvas: 'canvas.sydney.edu.au', aliases: ['USyd'] },
  { name: 'University of New South Wales', canvas: 'moodle.telt.unsw.edu.au', aliases: ['UNSW'] },
  { name: 'Monash University', canvas: 'lms.monash.edu', aliases: ['Monash'] },
  { name: 'University of Queensland', canvas: 'learn.uq.edu.au', aliases: ['UQ'] },
  { name: 'Australian National University', canvas: 'wattlecourses.anu.edu.au', aliases: ['ANU'] },
  { name: 'University of Auckland', canvas: 'canvas.auckland.ac.nz' },
  { name: 'University of Otago', canvas: 'blackboard.otago.ac.nz' },
  { name: 'University of British Columbia', canvas: 'canvas.ubc.ca', aliases: ['UBC'] },
  { name: 'University of Toronto', canvas: 'q.utoronto.ca', aliases: ['UofT'] },
  { name: 'McGill University', canvas: 'mycourses2.mcgill.ca', aliases: ['McGill'] },
  { name: 'Simon Fraser University', canvas: 'canvas.sfu.ca', aliases: ['SFU'] },
  { name: 'University of Amsterdam', canvas: 'canvas.uva.nl', aliases: ['UvA'] },
  { name: 'Vrije Universiteit Amsterdam', canvas: 'canvas.vu.nl', aliases: ['VU'] },
  { name: 'Utrecht University', canvas: 'uu.instructure.com' },
  { name: 'Erasmus University Rotterdam', canvas: 'canvas.eur.nl' },
  { name: 'Lund University', canvas: 'canvas.education.lu.se', aliases: ['Lund'] },
  { name: 'Uppsala University', canvas: 'uppsala.instructure.com' },
  { name: 'KTH Royal Institute of Technology', canvas: 'canvas.kth.se', aliases: ['KTH'] },
  { name: 'Stockholm University', canvas: 'canvas.su.se' },
  { name: 'University of Helsinki', canvas: 'helsinki.instructure.com' },
  { name: 'Norwegian University of Science and Technology', canvas: 'ntnu.instructure.com', aliases: ['NTNU'] },
  { name: 'University of Oslo', canvas: 'uio.instructure.com', aliases: ['UiO'] },
  { name: 'Aalborg University', canvas: 'aau.instructure.com', aliases: ['AAU'] },
  { name: 'Hong Kong University of Science and Technology', canvas: 'canvas.ust.hk', aliases: ['HKUST'] },
  { name: 'National University of Singapore', canvas: 'canvas.nus.edu.sg', aliases: ['NUS'] },
  { name: 'Tecnol\u00f3gico de Monterrey', canvas: 'experiencia21.tec.mx', aliases: ['Tec de Monterrey'] },
]

function normalise(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Schools matching what has been typed so far, best first.
 *
 * Matches on every word independently, so "florida at" finds Florida Atlantic
 * without the words being adjacent, and "atlantic florida" finds it too —
 * people do not type institution names in their official order.
 */
export function searchUniversities(query: string, limit = 6): University[] {
  const terms = normalise(query).split(' ').filter(Boolean)
  if (terms.length === 0) return []

  const scored: Array<{ university: University; score: number }> = []
  for (const university of UNIVERSITIES) {
    const haystacks = [university.name, ...(university.aliases ?? [])].map(normalise)
    let score = 0
    for (const term of terms) {
      // An alias match ("FAU") is a stronger signal than a word buried in a
      // long official name, and a name that starts with the term is stronger
      // than one that merely contains it.
      const best = haystacks.reduce((current, haystack) => {
        if (haystack === term) return Math.max(current, 4)
        if (haystack.startsWith(term)) return Math.max(current, 3)
        if (haystack.split(' ').some((word) => word.startsWith(term))) return Math.max(current, 2)
        if (haystack.includes(term)) return Math.max(current, 1)
        return current
      }, 0)
      // Every term must appear somewhere, or "florida tech" would match every
      // school in Florida.
      if (best === 0) { score = 0; break }
      score += best
    }
    if (score > 0) scored.push({ university, score })
  }

  return scored
    .sort((a, b) => b.score - a.score || a.university.name.localeCompare(b.university.name))
    .slice(0, limit)
    .map((entry) => entry.university)
}

/** True when the text already looks like a Canvas address rather than a name. */
export function looksLikeDomain(value: string): boolean {
  const trimmed = value.trim()
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(trimmed) || /^https?:\/\//i.test(trimmed)
}

/**
 * The Canvas host for whatever was typed.
 *
 * Typing a school's main domain is the obvious thing to do and it used to send
 * people somewhere wrong: "fau.edu" became `fau.edu/calendar`, the university's
 * public events page, rather than `canvas.fau.edu/calendar`. A bare domain is
 * matched against the Canvas hosts we know, so the root domain of a school
 * resolves to its actual Canvas address.
 *
 * Anything unrecognised is returned untouched — someone whose school is not in
 * the list still knows their own address better than this does.
 */
export function resolveCanvasHost(input: string): string {
  const host = input.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase()
  if (!host) return input.trim()

  const exact = UNIVERSITIES.find((university) => university.canvas.toLowerCase() === host)
  if (exact) return exact.canvas

  // "fau.edu" → "canvas.fau.edu"; "instructure.com" alone matches nothing,
  // because a shared vendor domain is not a school.
  if (!host.endsWith('instructure.com')) {
    const bySuffix = UNIVERSITIES.find((university) => university.canvas.toLowerCase().endsWith(`.${host}`))
    if (bySuffix) return bySuffix.canvas
  }
  return input.trim()
}

/**
 * A best guess at a Canvas host for a school that is not in the list.
 *
 * The list can never cover every institution on earth, and inventing entries
 * would be worse than admitting the gap — a wrong host sends a student to some
 * other university's login page. So an unknown domain gets the convention most
 * institutions follow, returned as an explicit guess the caller must label as
 * one and the user can correct.
 */
export function guessCanvasHost(input: string): { host: string; guessed: boolean } | null {
  const raw = input.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase()
  if (!raw || !raw.includes('.')) return null

  const known = resolveCanvasHost(raw)
  if (known !== raw) return { host: known, guessed: false }
  // Already a Canvas-looking host: take it at its word.
  if (raw.startsWith('canvas.') || raw.endsWith('instructure.com')) {
    return { host: raw, guessed: false }
  }
  return { host: `canvas.${raw}`, guessed: true }
}
