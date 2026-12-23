import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import {
  decodePrint,
  encodePrint,
  fits,
  matches,
  printOffer,
  readModel,
  scaled,
  solidGrams,
  type PrintSpec,
} from './print'
import { inspectStl, MAX_BYTES } from './stl'
import { termsInput, prohibited } from './terms'
import { ContractDetail, type Detail } from '../../src/components/contracts/ContractDetail'

const corners = [
  [0, 0, 0],
  [10, 0, 0],
  [10, 10, 0],
  [0, 10, 0],
  [0, 0, 10],
  [10, 0, 10],
  [10, 10, 10],
  [0, 10, 10],
]
const faces = (list: string[]) => list.map((f) => [...f].map((i) => corners[Number(i)]))
const cube = faces(['021', '032', '456', '467', '015', '054', '126', '165', '237', '276', '304', '347'])
function binary(mesh: number[][][]) {
  const b = Buffer.alloc(84 + 50 * mesh.length)
  b.write('solid misleading header')
  b.writeUInt32LE(mesh.length, 80)
  mesh.forEach((face, i) => face.flat().forEach((x, j) => b.writeFloatLE(x, 96 + 50 * i + 4 * j)))
  return b
}
const ascii = (mesh: number[][][]) =>
  Buffer.from(
    'solid sample\n' +
      mesh
        .map(
          (face) =>
            'facet normal 0 0 0\nouter loop\n' +
            face.map((p) => 'vertex ' + p.join(' ')).join('\n') +
            '\nendloop\nendfacet\n'
        )
        .join('') +
      'endsolid sample\n'
  )
const file = binary(cube)
const spec: PrintSpec = {
  material: 'PLA',
  color: 'Black',
  quantity: 2,
  size: [20, 20, 20],
  scale: 200,
  bytes: file.length,
  sha256: createHash('sha256').update(file).digest('hex'),
  link: 'https://example.com/stand.stl',
}

it('TCT-024 measures text and binary models the same way', () => {
  for (const encode of [binary, ascii]) {
    expect(inspectStl(encode(cube))).toEqual({
      triangles: 12,
      size: [10, 10, 10],
      volumeMm3: 1000,
      watertight: true,
    })
    const open = inspectStl(encode(cube.slice(1)))
    expect([open.watertight, open.volumeMm3]).toEqual([false, null])
  }
})

it('TCT-024 rejects damaged, oversized and hostile model files', () => {
  for (const encode of [binary, ascii]) {
    const good = encode(cube)
    for (const bad of [
      encode([]),
      encode(faces(['000'])),
      good.subarray(0, -20),
      Buffer.concat([good, Buffer.from(' extra')]),
    ])
      expect(() => inspectStl(bad)).toThrow(/STL/)
    for (const x of [NaN, Infinity])
      expect(() => inspectStl(encode([[[x, 0, 0], corners[1], corners[2]]]))).toThrow()
    expect(() => inspectStl(good, 11)).toThrow()
  }
  const lie = binary(cube)
  lie.writeUInt32LE(0xffffffff, 80)
  expect(() => inspectStl(lie)).toThrow()
  expect(() => inspectStl(Buffer.from('solid' + ' '.repeat(200000)))).toThrow()
  expect(() => inspectStl(Buffer.from('<html>not a model</html>'))).toThrow()
  expect(() => inspectStl(Buffer.alloc(MAX_BYTES + 1))).toThrow()
})

it('TCT-024 round-trips readable terms the server accepts and refuses anything else', () => {
  const text = encodePrint(spec)
  expect(decodePrint(text)).toEqual(spec)
  const offer = printOffer('b', 'Phone stand', spec, '5')
  expect(termsInput.safeParse(offer.terms).success).toBe(true)
  expect(prohibited(offer.terms.deliverable)).toBe(false)
  for (const patch of [
    { link: 'javascript:alert(1)' },
    { link: 'http://example.com/a.stl' },
    { link: 'https://user:pass@example.com/' },
    { color: 'Black\nQuantity: 5' },
    { color: ' ' },
    { quantity: 6 },
    { quantity: 1.5 },
    { scale: 9 },
    { scale: 401 },
    { bytes: MAX_BYTES + 1 },
    { sha256: 'z'.repeat(64) },
    { size: [0, 1, 1] },
  ] as Partial<PrintSpec>[])
    expect(() => encodePrint({ ...spec, ...patch }), JSON.stringify(patch)).toThrow()
  for (const other of ['', 'Website (SCHOLARCAL-SITE-V1)', text + '\nMore: 1', ' ' + text])
    expect(decodePrint(other)).toBeNull()
})

it('TCT-024 keeps one request id for a resend and a new one after an edit', () => {
  const first = printOffer('b', 'Stand', spec, '')
  const id = (...args: Parameters<typeof printOffer>) => printOffer(...args).contract_request_id
  expect(id('b', 'Stand', spec, '', first)).toBe(first.contract_request_id)
  expect(id('b', 'Stand', { ...spec, color: 'Red' }, '', first)).not.toBe(first.contract_request_id)
  expect(id('c', 'Stand', spec, '', first)).not.toBe(first.contract_request_id)
  expect(id('b', 'Stand', spec, '0', first)).not.toBe(first.contract_request_id)
})

it('TCT-024 matches only the agreed file and catches a wrong stated size', async () => {
  const model = await readModel(new Blob([file]))
  expect(matches(spec, model)).toBe(true)
  expect(matches({ ...spec, size: [5, 5, 5] }, model)).toBe(false)
  expect(matches(spec, await readModel(new Blob([ascii(cube)])))).toBe(false)
  expect(scaled([10, 10, 10], 200)).toEqual([20, 20, 20])
  expect(fits([256, 256, 256])).toBe(true)
  expect(fits([10, 256.1, 10])).toBe(false)
  expect(solidGrams(1000, spec)).toBeCloseTo(19.84)
})

it('TCT-024 shows print details to the recipient and leaves other deliverables as text', () => {
  const detail = (deliverable: string): Detail => ({
    id: '1',
    revision: 1,
    current_version: 1,
    contract_request_id: 'r',
    state: 'offered',
    sender_user_id: 'a',
    recipient_user_id: 'b',
    events: [],
    versions: [
      {
        author_user_id: 'a',
        terms_hash: '',
        terms: {
          task: 'Stand',
          deliverable,
          return_method: 'report_text',
          reply: null,
          expiry: '2026-12-25T00:00:00Z',
          deadline: null,
          reward_credits: null,
          limits: {
            no_spending: true,
            no_sending_mail: true,
            no_deleting: true,
            ask_before_out_of_scope: true,
          },
        },
      },
    ],
  })
  const html = (d: string) =>
    renderToStaticMarkup(<ContractDetail c={detail(d)} user="b" write={async () => {}} busy={false} />)
  const shown = html(encodePrint({ ...spec, color: '<img src=x>' }))
  for (const text of [
    '2 copies',
    '20 × 20 × 20 mm',
    'example.com',
    'Check the downloaded STL',
    'Accept',
    'noopener',
  ])
    expect(shown).toContain(text)
  expect(shown).not.toContain('<img')
  expect(html('A patch')).toContain('<bdi>A patch</bdi>')
  expect(html('A patch')).not.toContain('Check the downloaded STL')
})
