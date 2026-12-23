import { decodePrint, encodePrint, type PrintSpec } from './print'

export const CURRENCIES = ['USD', 'CAD', 'EUR', 'GBP', 'MXN'] as const
export const MAX_CENTS = 10_000_000
export const FAILED_PRINTS =
  'The printer’s owner covers machine and slicing failures. The customer covers faults in the model file.'
const MARK = 'Quote (SCHOLARCAL-QUOTE-V1)'

/** Money is whole cents. The total is always derived, never stored as a separate claim. */
export type Quote = {
  currency: (typeof CURRENCIES)[number]
  print: number
  labor: number
  shipping: number
  allowance: number
  days: number
  failed: string
}
const PARTS = [
  ['print', 'Print'],
  ['labor', 'Labor'],
  ['shipping', 'Shipping'],
  ['allowance', 'Failure allowance'],
] as const
export const total = (q: Quote) => q.print + q.labor + q.shipping + q.allowance
export const allowanceFor = (print: number, labor: number, percent: number) =>
  Math.round(((print + labor) * percent) / 100)
export const money = (cents: number, currency: string) =>
  currency + ' ' + Math.floor(cents / 100) + '.' + String(cents % 100).padStart(2, '0')
/** Reads "12", "12.5" or "12.50" without floating point. Empty is zero. */
export function cents(value: string) {
  const m = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(value.trim() || '0')
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null
}

function encodeQuote(q: Quote) {
  const text = [
    MARK,
    ...PARTS.map(([key, label]) => label + ': ' + money(q[key], q.currency)),
    'Total: ' + money(total(q), q.currency),
    'Ready in: ' + q.days + ' business days',
    'Failed prints: ' + q.failed,
  ].join('\n')
  if (!decodeQuote(text)) throw new Error('Check the quote and try again.')
  return text
}
const amount = '(\\d{1,6}\\.\\d{2})'
const FORMAT = new RegExp(
  '^' +
    MARK.replace(/[()]/g, '\\$&') +
    '\\nPrint: (' +
    CURRENCIES.join('|') +
    ') ' +
    amount +
    '\\nLabor: \\1 ' +
    amount +
    '\\nShipping: \\1 ' +
    amount +
    '\\nFailure allowance: \\1 ' +
    amount +
    '\\nTotal: \\1 ' +
    amount +
    '\\nReady in: (\\d{1,2}) business days\\nFailed prints: ([^\\r\\n]{1,300})$'
)
function decodeQuote(text: string): Quote | null {
  const m = FORMAT.exec(text)
  if (!m) return null
  const [print, labor, shipping, allowance, sum] = m.slice(2, 7).map((x) => cents(x)!)
  const q = {
    currency: m[1] as Quote['currency'],
    print,
    labor,
    shipping,
    allowance,
    days: Number(m[7]),
    failed: m[8],
  }
  // Reject a stated total that does not match its lines, so nobody signs a misleading price.
  return sum === total(q) && sum > 0 && sum <= MAX_CENTS && q.days >= 1 && q.days <= 60 && q.failed.trim()
    ? q
    : null
}

export type PrintOrder = { spec: PrintSpec; quote: Quote | null }
export const encodeOrder = (spec: PrintSpec, quote: Quote) => encodePrint(spec) + '\n\n' + encodeQuote(quote)
export function decodeOrder(text = ''): PrintOrder | null {
  const at = text.indexOf('\n\n')
  const spec = decodePrint(at < 0 ? text : text.slice(0, at))
  if (!spec) return null
  if (at < 0) return { spec, quote: null }
  const quote = decodeQuote(text.slice(at + 2))
  return quote && { spec, quote }
}
