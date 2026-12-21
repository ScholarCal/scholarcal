import { describe, expect, it } from 'vitest'

import { inspectAudioDuration, MAX_TRANSCRIPTION_SEGMENT_SECONDS } from './audioDuration'

function pcmWav(seconds: number, sampleRate = 8000): Buffer {
  const channels = 1
  const bitsPerSample = 16
  const sampleCount = Math.ceil(seconds * sampleRate)
  const dataBytes = sampleCount * channels * (bitsPerSample / 8)
  const buffer = Buffer.alloc(44 + dataBytes)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataBytes, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28)
  buffer.writeUInt16LE(channels * (bitsPerSample / 8), 32)
  buffer.writeUInt16LE(bitsPerSample, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataBytes, 40)
  return buffer
}

function encodeEbmlSize(size: number): Buffer {
  for (let length = 1; length <= 4; length += 1) {
    const maximum = (2 ** (7 * length)) - 2
    if (size > maximum) continue

    const encoded = Buffer.alloc(length)
    let remaining = size
    for (let index = length - 1; index >= 0; index -= 1) {
      encoded[index] = remaining & 0xff
      remaining = Math.floor(remaining / 256)
    }
    encoded[0] |= 1 << (8 - length)
    return encoded
  }
  throw new Error('Test EBML element is too large')
}

function ebmlElement(id: string, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from(id, 'hex'), encodeEbmlSize(payload.length), payload])
}

function unknownSizeEbmlElement(id: string, payload: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from(id, 'hex'),
    // Eight-byte unknown-size VINT, as emitted for Electron's WebM Segment.
    Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
    payload,
  ])
}

function ebmlUnsigned(value: number): Buffer {
  const bytes: number[] = []
  let remaining = value
  do {
    bytes.unshift(remaining & 0xff)
    remaining = Math.floor(remaining / 256)
  } while (remaining > 0)
  return Buffer.from(bytes)
}

/**
 * Chromium/Electron MediaRecorder emits this valid WebM shape without the
 * optional Info/Duration element. The server must derive duration from the
 * media timeline instead of rejecting every desktop recording.
 */
function electronWebmWithoutDeclaredDuration(lastTimestampMs: number): Buffer {
  const ebmlHeader = ebmlElement('1a45dfa3', Buffer.concat([
    ebmlElement('4286', ebmlUnsigned(1)),
    ebmlElement('42f7', ebmlUnsigned(1)),
    ebmlElement('42f2', ebmlUnsigned(4)),
    ebmlElement('42f3', ebmlUnsigned(8)),
    ebmlElement('4282', Buffer.from('webm')),
    ebmlElement('4287', ebmlUnsigned(4)),
    ebmlElement('4285', ebmlUnsigned(2)),
  ]))
  const info = ebmlElement('1549a966', Buffer.concat([
    ebmlElement('2ad7b1', ebmlUnsigned(1_000_000)),
    ebmlElement('4d80', Buffer.from('Chrome')),
    ebmlElement('5741', Buffer.from('Chrome')),
  ]))
  const sampleRate = Buffer.alloc(8)
  sampleRate.writeDoubleBE(48_000)
  const tracks = ebmlElement('1654ae6b', ebmlElement('ae', Buffer.concat([
    ebmlElement('d7', ebmlUnsigned(1)),
    ebmlElement('73c5', ebmlUnsigned(1)),
    ebmlElement('83', ebmlUnsigned(2)),
    ebmlElement('86', Buffer.from('A_OPUS')),
    ebmlElement('e1', Buffer.concat([
      ebmlElement('b5', sampleRate),
      ebmlElement('9f', ebmlUnsigned(1)),
    ])),
  ])))
  const cluster = (timestampMs: number) => ebmlElement('1f43b675', Buffer.concat([
    ebmlElement('e7', ebmlUnsigned(timestampMs)),
    // Track 1, relative timestamp 0, keyframe flag, one 20 ms Opus frame.
    ebmlElement('a3', Buffer.from([0x81, 0x00, 0x00, 0x80, 0xf8, 0xff])),
  ]))
  const segment = unknownSizeEbmlElement('18538067', Buffer.concat([
    info,
    tracks,
    cluster(0),
    cluster(lastTimestampMs),
  ]))

  return Buffer.concat([ebmlHeader, segment])
}

function uint32(value: number): Buffer {
  const buffer = Buffer.alloc(4)
  buffer.writeUInt32BE(value)
  return buffer
}

function isoBox(type: string, payload: Buffer): Buffer {
  return Buffer.concat([uint32(payload.length + 8), Buffer.from(type, 'ascii'), payload])
}

function fullIsoBox(type: string, flags: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(4)
  header.writeUIntBE(flags, 1, 3)
  return isoBox(type, Buffer.concat([header, payload]))
}

/** Safari MediaRecorder-style fragmented AAC/MP4 with zero declared duration. */
function fragmentedMp4WithoutDeclaredDuration(sampleCount: number): Buffer {
  const trackId = 1
  const timescale = 48_000
  const sampleDuration = 1_024
  const tkhd = fullIsoBox('tkhd', 0, Buffer.concat([
    uint32(0), uint32(0), uint32(trackId), uint32(0),
  ]))
  const mdhd = fullIsoBox('mdhd', 0, Buffer.concat([
    uint32(0), uint32(0), uint32(timescale), uint32(0),
  ]))
  const hdlr = fullIsoBox('hdlr', 0, Buffer.concat([uint32(0), Buffer.from('soun')]))
  const trak = isoBox('trak', Buffer.concat([tkhd, isoBox('mdia', Buffer.concat([mdhd, hdlr]))]))
  const trex = fullIsoBox('trex', 0, Buffer.concat([
    uint32(trackId), uint32(1), uint32(sampleDuration), uint32(0), uint32(0),
  ]))
  const moov = isoBox('moov', Buffer.concat([trak, isoBox('mvex', trex)]))
  const tfhd = fullIsoBox('tfhd', 0, uint32(trackId))
  const tfdt = fullIsoBox('tfdt', 0, uint32(0))
  const trun = fullIsoBox('trun', 0, uint32(sampleCount))
  const moof = isoBox('moof', isoBox('traf', Buffer.concat([tfhd, tfdt, trun])))
  const ftyp = isoBox('ftyp', Buffer.from('M4A \u0000\u0000\u0002\u0000M4A isom', 'binary'))
  return Buffer.concat([ftyp, moov, moof, isoBox('mdat', Buffer.from([1, 2, 3, 4]))])
}

describe('inspectAudioDuration', () => {
  it('uses parsed container duration for whole-minute billing', async () => {
    await expect(inspectAudioDuration(pcmWav(2), 'audio/wav')).resolves.toMatchObject({
      seconds: 2,
      billableMinutes: 1,
    })
    await expect(inspectAudioDuration(pcmWav(61), 'audio/wav')).resolves.toMatchObject({
      seconds: 61,
      billableMinutes: 2,
    })
  })

  it('fails closed for an unreadable container', async () => {
    await expect(inspectAudioDuration(Buffer.from('not audio'), 'audio/webm')).rejects.toMatchObject({
      code: 'AUDIO_DURATION_UNREADABLE',
    })
  })

  it('derives Electron WebM duration when the container omits Info/Duration', async () => {
    await expect(
      inspectAudioDuration(electronWebmWithoutDeclaredDuration(61_000), 'audio/webm;codecs=opus'),
    ).resolves.toEqual({
      seconds: 61.02,
      billableMinutes: 2,
    })
  })

  it('still rejects an overlong Electron WebM with no declared duration', async () => {
    await expect(
      inspectAudioDuration(
        electronWebmWithoutDeclaredDuration(MAX_TRANSCRIPTION_SEGMENT_SECONDS * 1000),
        'audio/webm;codecs=opus',
      ),
    ).rejects.toMatchObject({ code: 'AUDIO_SEGMENT_TOO_LONG' })
  })

  it('derives iOS fragmented MP4 duration from its AAC sample timeline', async () => {
    await expect(
      inspectAudioDuration(fragmentedMp4WithoutDeclaredDuration(480), 'audio/mp4'),
    ).resolves.toEqual({
      seconds: 10.24,
      billableMinutes: 1,
    })
  })

  it('rejects a segment longer than the recorder rotation boundary', async () => {
    await expect(
      inspectAudioDuration(pcmWav(MAX_TRANSCRIPTION_SEGMENT_SECONDS + 1), 'audio/wav'),
    ).rejects.toMatchObject({ code: 'AUDIO_SEGMENT_TOO_LONG' })
  })
})
