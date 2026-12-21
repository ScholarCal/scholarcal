/**
 * Query understanding for knowledge search and /ask (KNW-007).
 *
 * Questions are mostly filler for keyword matching: in "What did Golden say I
 * should do?" only "Golden" identifies anything, and "say"/"do" match half of
 * every transcript. For question-style queries the keyword half of hybrid
 * search gets the content words only, while the embedding still sees the
 * whole question (its intent). Capitalised words that are not filler are
 * treated as proper nouns (likely people) and drive the ranking boosts in
 * rankKnowledgeHits.
 */

const QUESTION_STARTERS = new Set([
  'what', 'who', 'whom', 'whose', 'when', 'where', 'why', 'how', 'which',
  'did', 'do', 'does', 'is', 'are', 'was', 'were', 'can', 'could', 'should', 'would', 'will', 'has', 'have', 'had',
  'tell', 'remind', 'show', 'find', 'list', 'summarize', 'summarise', 'recap', 'give',
])

/** Words that carry no searchable content in a question about the owner's data. */
export const QUESTION_FILLER = new Set([
  ...QUESTION_STARTERS,
  'i', 'me', 'my', 'mine', 'myself', 'we', 'us', 'our', 'ours', 'you', 'your', 'he', 'him', 'his', 'she', 'her',
  'hers', 'they', 'them', 'their', 'it', 'its', 'this', 'that', 'these', 'those', 'there', 'here',
  'a', 'an', 'the', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'about', 'from', 'by', 'into',
  'during', 'after', 'before', 'over', 'up', 'as', 'if', 'so', 'than', 'then', 'any', 'some', 'all',
  'be', 'been', 'being', 'am', 'may', 'might', 'must', 'shall', 'need', 'needs', 'ought',
  'say', 'says', 'said', 'saying', 'tell', 'tells', 'told', 'mention', 'mentioned', 'talk', 'talked', 'talking',
  'speak', 'spoke', 'discuss', 'discussed', 'think', 'thought', 'want', 'wanted', 'ask', 'asked', 'get', 'got',
  'go', 'going', 'make', 'made', 'know', 'please', 'again', 'exactly', 'actually', 'really', 'just', 'also',
  'meeting', 'meetings', 'call', 'calls', 'chat', 'conversation', 'session', 'last', 'recent', 'recently', 'ever',
  'thing', 'things', 'stuff', 'anything', 'something', 'everything',
])

export type QueryAnalysis = {
  /** The query as the user typed it (used for the embedding). */
  original: string
  isQuestion: boolean
  /** Content words, lowercased, in order. */
  keywords: string[]
  /** What the keyword half of hybrid search should match. */
  keywordQuery: string
  /** Capitalised non-filler words ("Golden", "Isaac"): probable names. */
  properNouns: string[]
}

const TOKEN = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu

function stripPossessive(word: string): string {
  return word.replace(/['’]s$/i, '').replace(/['’]$/, '')
}

export function analyzeQuery(query: string): QueryAnalysis {
  const original = query.trim()
  const tokens = (original.match(TOKEN) ?? []).map(stripPossessive).filter(Boolean)
  const lower = tokens.map((token) => token.toLowerCase())
  const isQuestion = original.endsWith('?') || (lower.length > 1 && QUESTION_STARTERS.has(lower[0]))
  // Quotes and -exclusions are explicit search syntax: never rewrite them.
  const explicitSyntax = /"/.test(original) || /(^|\s)-\S/.test(original)

  const keywords: string[] = []
  const properNouns: string[] = []
  const capitalised = (index: number) => index < tokens.length && /^\p{Lu}/u.test(tokens[index]) && !QUESTION_FILLER.has(lower[index])
  tokens.forEach((token, index) => {
    const word = lower[index]
    if (isQuestion && QUESTION_FILLER.has(word)) return
    if (!keywords.includes(word)) keywords.push(word)
    // A capital on the first word is just sentence case ("Budget review"),
    // unless it is the whole query ("Golden") or starts a name ("Isaac Golden").
    const sentenceCase = index === 0 && tokens.length > 1 && !capitalised(1)
    if (capitalised(index) && !sentenceCase && !properNouns.includes(token)) properNouns.push(token)
  })

  const keywordQuery = !explicitSyntax && isQuestion && keywords.length > 0 ? keywords.join(' ') : original
  return { original, isQuestion, keywords, keywordQuery, properNouns }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Whole-word, case-insensitive match ("Golden" in "Isaac Golden", not in "goldenrod"). */
export function containsWord(text: string, word: string, caseSensitive = false): boolean {
  if (!text || !word) return false
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(word)}(?=$|[^\\p{L}\\p{N}])`, caseSensitive ? 'u' : 'iu').test(text)
}
