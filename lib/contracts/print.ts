import { credits, taskOffer, type Offer } from './offer'
import { inspectStl, MAX_BYTES } from './stl'

export const PRINT_MARK = '3D print (SCHOLARCAL-PRINT-V1)'
export const MATERIALS = ['PLA', 'PETG', 'TPU', 'ABS', 'ASA', 'PC', 'Nylon'] as const
/** Offered when a contact has not listed what they stock. */
export const COMMON_MATERIALS = ['PLA', 'PETG', 'TPU'] as const
/** One common desktop build area. Contacts cannot publish their own printer's size yet. */
export const BUILD_MM = 256
const DENSITY = { PLA: 1.24, PETG: 1.27, TPU: 1.2, ABS: 1.04, ASA: 1.07, PC: 1.2, Nylon: 1.12 }

export type PrintSpec = {
  material: (typeof MATERIALS)[number]
  color: string
  quantity: number
  /** Finished size of one copy in millimetres, after scaling. */
  size: [number, number, number]
  scale: number
  bytes: number
  sha256: string
  link: string
}
export type Model = {
  bytes: number
  sha256: string
  size: [number, number, number]
  volumeMm3: number | null
}

const round = (x: number) => Math.round(x * 10) / 10
export const scaled = (size: PrintSpec['size'], scale: number) =>
  size.map((x) => Math.max(0.1, round((x * scale) / 100))) as PrintSpec['size']
export const fits = (size: PrintSpec['size']) => size.every((x) => x <= BUILD_MM)
/** Weight if printed solid. Infill, supports and waste change the real figure. */
export const solidGrams = (volumeMm3: number, spec: Pick<PrintSpec, 'material' | 'quantity' | 'scale'>) =>
  (volumeMm3 * (spec.scale / 100) ** 3 * spec.quantity * DENSITY[spec.material]) / 1000

export function safeLink(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 2000
      ? url.href
      : null
  } catch {
    return null
  }
}

// Readable lines rather than JSON: phones, push notices and agents show the signed text as is.
export function encodePrint(spec: PrintSpec) {
  const text = [
    PRINT_MARK,
    'Material: ' + spec.material,
    'Color: ' + spec.color,
    'Quantity: ' + spec.quantity,
    'Size each: ' + spec.size.join(' x ') + ' mm',
    'Scale: ' + spec.scale + '%',
    'STL bytes: ' + spec.bytes,
    'STL SHA-256: ' + spec.sha256,
    'Model link: ' + spec.link,
  ].join('\n')
  if (!decodePrint(text)) throw new Error('Check the print details and try again.')
  return text
}

const FORMAT = new RegExp(
  '^' +
    PRINT_MARK.replace(/[()]/g, '\\$&') +
    '\\nMaterial: (' +
    MATERIALS.join('|') +
    ')\\nColor: ([^\\r\\n]{1,48})\\nQuantity: ([1-5])\\nSize each: ([\\d.]{1,9}) x ([\\d.]{1,9}) x ([\\d.]{1,9}) mm' +
    '\\nScale: (\\d{2,3})%\\nSTL bytes: (\\d{1,8})\\nSTL SHA-256: ([a-f0-9]{64})\\nModel link: (\\S{1,2000})$'
)
export function decodePrint(text: string): PrintSpec | null {
  const m = FORMAT.exec(text)
  if (!m) return null
  const size = [m[4], m[5], m[6]].map(Number) as PrintSpec['size']
  const scale = Number(m[7]),
    bytes = Number(m[8]),
    link = safeLink(m[10])
  if (!link || link !== m[10] || !m[2].trim() || !size.every((x) => x > 0)) return null
  if (scale < 10 || scale > 400 || !bytes || bytes > MAX_BYTES) return null
  return {
    material: m[1] as PrintSpec['material'],
    color: m[2],
    quantity: Number(m[3]),
    size,
    scale,
    bytes,
    sha256: m[9],
    link,
  }
}

export async function readModel(file: Blob): Promise<Model> {
  if (file.size > MAX_BYTES) throw new Error('Choose an STL file under 20 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const { size, volumeMm3 } = inspectStl(bytes)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return {
    bytes: bytes.length,
    sha256: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''),
    size,
    volumeMm3,
  }
}

/** The size in the terms comes from the requester, so measure the real file as well as its fingerprint. */
export function matches(spec: PrintSpec, model: Model) {
  return (
    model.sha256 === spec.sha256 &&
    model.bytes === spec.bytes &&
    scaled(model.size, spec.scale).every((x, i) => x === spec.size[i])
  )
}

export function printOffer(
  recipient: string,
  task: string,
  spec: PrintSpec,
  reward: string,
  previous?: Offer | null
) {
  return taskOffer(
    recipient,
    { task, deliverable: encodePrint(spec), return_method: 'report_text', reward_credits: credits(reward) },
    previous
  )
}
