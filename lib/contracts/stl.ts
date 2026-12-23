// Reads an untrusted STL in the browser. Coordinates are taken as millimetres, as slicers do.
export const MAX_BYTES = 20 * 1024 * 1024
export const MAX_TRIANGLES = 500_000
const MAX_DIMENSION = 1e6
type Vec = [number, number, number]
type Add = (normal: Vec, a: Vec, b: Vec, c: Vec) => void
export type Inspection = {
  triangles: number
  size: Vec
  volumeMm3: number | null
  watertight: boolean
}
const invalid = (): never => {
  throw new Error('This file is not a complete STL model.')
}

function readAscii(bytes: Uint8Array, add: Add) {
  const text = new TextDecoder('latin1').decode(bytes)
  if (/[^\t\r\n -~]/.test(text)) invalid()
  const header = /^\s*solid(?:[ \t][^\r\n]*)?[\r\n]/i.exec(text) ?? invalid()
  // Scan once, without splitting an untrusted file into millions of strings.
  const token = /\s*([^\s]{1,64})(?=\s|$)/y
  token.lastIndex = header[0].length
  const next = () => (token.exec(text) ?? invalid())[1].toLowerCase()
  const expect = (word: string) => {
    if (next() !== word) invalid()
  }
  const number = () => {
    const word = next()
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/.test(word)) invalid()
    return Number(word)
  }
  const vector = (): Vec => [number(), number(), number()]
  const vertex = () => {
    expect('vertex')
    return vector()
  }
  for (;;) {
    const kind = next()
    if (kind === 'endsolid') {
      if (/[\r\n]/.test(text.slice(token.lastIndex).trimEnd())) invalid()
      return
    }
    if (kind !== 'facet') invalid()
    expect('normal')
    const normal = vector()
    expect('outer')
    expect('loop')
    add(normal, vertex(), vertex(), vertex())
    expect('endloop')
    expect('endfacet')
  }
}

function readBinary(view: DataView, add: Add) {
  const vector = (i: number): Vec => [
    view.getFloat32(i, true),
    view.getFloat32(i + 4, true),
    view.getFloat32(i + 8, true),
  ]
  for (let i = 84; i < view.byteLength; i += 50)
    add(vector(i), vector(i + 12), vector(i + 24), vector(i + 36))
}

/** Every edge must be shared by exactly two triangles, in opposite directions. */
function closed(points: Float64Array) {
  const n = points.length / 3
  const order = Uint32Array.from({ length: n }, (_, i) => i)
  const compare = (a: number, b: number) =>
    points[3 * a] - points[3 * b] ||
    points[3 * a + 1] - points[3 * b + 1] ||
    points[3 * a + 2] - points[3 * b + 2]
  order.sort(compare)
  const ids = new Uint32Array(n)
  let id = 0
  for (let i = 0; i < n; i++) {
    if (i && compare(order[i - 1], order[i])) id++
    ids[order[i]] = id
  }
  const edges = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const a = ids[i],
      b = ids[i % 3 === 2 ? i - 2 : i + 1]
    edges[i] = 2 * (Math.min(a, b) * n + Math.max(a, b)) + Number(a > b)
  }
  edges.sort()
  for (let i = 0; i < n; i += 2)
    if (edges[i] % 2 || edges[i + 1] !== edges[i] + 1 || edges[i + 2] === edges[i]) return false
  return true
}

export function inspectStl(bytes: Uint8Array, maxTriangles = MAX_TRIANGLES): Inspection {
  if (!bytes.length || bytes.length > MAX_BYTES) invalid()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = (bytes.length - 84) / 50
  const binary = bytes.length >= 84 && Number.isInteger(count) && view.getUint32(80, true) === count
  if (binary && count > maxTriangles) invalid()
  // Even the shortest text facet needs more than 50 bytes.
  const capacity = binary ? count : Math.min(maxTriangles, Math.floor(bytes.length / 50))
  const points = new Float64Array(capacity * 9)
  const min: Vec = [Infinity, Infinity, Infinity],
    max: Vec = [-Infinity, -Infinity, -Infinity]
  let origin: Vec | undefined
  let triangles = 0,
    sixVolume = 0
  const add: Add = (normal, a, b, c) => {
    if (triangles >= capacity || !normal.every(Number.isFinite)) invalid()
    let offset = 9 * triangles++
    for (const p of [a, b, c])
      for (let i = 0; i < 3; i++) {
        const x = p[i]
        if (!Number.isFinite(x) || Math.abs(x) > 1e9) invalid()
        min[i] = Math.min(min[i], x)
        max[i] = Math.max(max[i], x)
        if (max[i] - min[i] > MAX_DIMENSION) invalid()
        points[offset++] = x
      }
    // Measure from the first vertex to avoid cancellation far from the origin.
    origin ??= a
    const [u, v, w] = b.map((x, i) => x - a[i]),
      [r, s, t] = c.map((x, i) => x - a[i])
    const x = v * t - w * s,
      y = w * r - u * t,
      z = u * s - v * r
    if (!Math.hypot(x, y, z)) invalid()
    sixVolume += (a[0] - origin[0]) * x + (a[1] - origin[1]) * y + (a[2] - origin[2]) * z
  }
  if (binary) readBinary(view, add)
  else readAscii(bytes, add)
  const size = max.map((x, i) => x - min[i]) as Vec
  if (!triangles || size.some((x) => x <= 0)) invalid()
  const watertight = closed(points.subarray(0, 9 * triangles))
  return { triangles, size, watertight, volumeMm3: watertight ? Math.abs(sixVolume) / 6 : null }
}
