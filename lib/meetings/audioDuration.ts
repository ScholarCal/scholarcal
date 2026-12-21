import { parseBuffer } from 'music-metadata'

import { MeetingError } from './errors'

/** Extension recorders rotate complete one-minute containers. */
export const MAX_TRANSCRIPTION_SEGMENT_SECONDS = 90

const EBML_ID_SEGMENT = 0x18538067
const EBML_ID_INFO = 0x1549a966
const EBML_ID_TIMECODE_SCALE = 0x2ad7b1
const EBML_ID_TRACKS = 0x1654ae6b
const EBML_ID_TRACK_ENTRY = 0xae
const EBML_ID_TRACK_NUMBER = 0xd7
const EBML_ID_TRACK_TYPE = 0x83
const EBML_ID_CODEC_ID = 0x86
const EBML_ID_DEFAULT_DURATION = 0x23e383
const EBML_ID_CLUSTER = 0x1f43b675
const EBML_ID_CLUSTER_TIMESTAMP = 0xe7
const EBML_ID_SIMPLE_BLOCK = 0xa3
const EBML_ID_BLOCK_GROUP = 0xa0
const EBML_ID_BLOCK = 0xa1

const MATROSKA_SEGMENT_LEVEL_IDS = new Set([
  0x114d9b74, // SeekHead
  EBML_ID_INFO,
  EBML_ID_TRACKS,
  EBML_ID_CLUSTER,
  0x1c53bb6b, // Cues
  0x1941a469, // Attachments
  0x1043a770, // Chapters
  0x1254c367, // Tags
])

type EbmlVint = {
  length: number
  value: number
  unknown: boolean
}

type EbmlElement = {
  id: number
  start: number
  dataStart: number
  dataEnd: number
  unknownSize: boolean
}

type WebmTrack = {
  number: number
  type: number
  codecId?: string
  defaultDurationSeconds?: number
}

type WebmBlock = {
  trackNumber: number
  timestampTicks: number
  packetStart?: number
  packetEnd?: number
}

type IsoBox = {
  type: string
  dataStart: number
  dataEnd: number
}

function readUInt64BE(buffer: Buffer, offset: number): number | null {
  if (offset < 0 || offset + 8 > buffer.length) return null
  const value = buffer.readBigUInt64BE(offset)
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null
}

function readIsoBoxes(buffer: Buffer, start = 0, end = buffer.length): IsoBox[] {
  const boxes: IsoBox[] = []
  let offset = start
  while (offset + 8 <= end) {
    let size = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    let headerSize = 8
    if (size === 1) {
      const largeSize = readUInt64BE(buffer, offset + 8)
      if (largeSize == null) break
      size = largeSize
      headerSize = 16
    } else if (size === 0) {
      size = end - offset
    }
    if (size < headerSize || offset + size > end || !/^[\x20-\x7e]{4}$/.test(type)) break
    boxes.push({ type, dataStart: offset + headerSize, dataEnd: offset + size })
    offset += size
  }
  return boxes
}

function childIsoBoxes(buffer: Buffer, box: IsoBox): IsoBox[] {
  return readIsoBoxes(buffer, box.dataStart, box.dataEnd)
}

function isoBox(boxes: IsoBox[], type: string): IsoBox | undefined {
  return boxes.find((box) => box.type === type)
}

function parseIsoTrackId(buffer: Buffer, tkhd: IsoBox): number | null {
  if (tkhd.dataStart + 4 > tkhd.dataEnd) return null
  const version = buffer[tkhd.dataStart]
  const offset = tkhd.dataStart + (version === 1 ? 20 : 12)
  return offset + 4 <= tkhd.dataEnd ? buffer.readUInt32BE(offset) : null
}

function parseIsoMediaHeader(buffer: Buffer, mdhd: IsoBox): {
  timescale: number
  durationTicks: number | null
} | null {
  if (mdhd.dataStart + 4 > mdhd.dataEnd) return null
  const version = buffer[mdhd.dataStart]
  const timescaleOffset = mdhd.dataStart + (version === 1 ? 20 : 12)
  const durationOffset = timescaleOffset + 4
  if (timescaleOffset + 4 > mdhd.dataEnd) return null
  const timescale = buffer.readUInt32BE(timescaleOffset)
  if (timescale <= 0) return null
  if (version === 1) {
    const duration = readUInt64BE(buffer, durationOffset)
    return { timescale, durationTicks: duration === 0 ? null : duration }
  }
  if (durationOffset + 4 > mdhd.dataEnd) return null
  const duration = buffer.readUInt32BE(durationOffset)
  return { timescale, durationTicks: duration === 0 || duration === 0xffff_ffff ? null : duration }
}

function isIsoAudioTrack(buffer: Buffer, trak: IsoBox): boolean {
  const mdia = isoBox(childIsoBoxes(buffer, trak), 'mdia')
  if (!mdia) return false
  const hdlr = isoBox(childIsoBoxes(buffer, mdia), 'hdlr')
  return Boolean(hdlr && hdlr.dataStart + 12 <= hdlr.dataEnd
    && buffer.toString('ascii', hdlr.dataStart + 8, hdlr.dataStart + 12) === 'soun')
}

function parseTrexDefaults(buffer: Buffer, moov: IsoBox): Map<number, number> {
  const defaults = new Map<number, number>()
  const mvex = isoBox(childIsoBoxes(buffer, moov), 'mvex')
  if (!mvex) return defaults
  for (const trex of childIsoBoxes(buffer, mvex).filter((box) => box.type === 'trex')) {
    if (trex.dataStart + 16 > trex.dataEnd) continue
    const trackId = buffer.readUInt32BE(trex.dataStart + 4)
    const defaultSampleDuration = buffer.readUInt32BE(trex.dataStart + 12)
    if (trackId > 0 && defaultSampleDuration > 0) defaults.set(trackId, defaultSampleDuration)
  }
  return defaults
}

function parseTfhd(buffer: Buffer, tfhd: IsoBox): { trackId: number; defaultDuration: number | null } | null {
  if (tfhd.dataStart + 8 > tfhd.dataEnd) return null
  const flags = buffer.readUIntBE(tfhd.dataStart + 1, 3)
  const trackId = buffer.readUInt32BE(tfhd.dataStart + 4)
  let offset = tfhd.dataStart + 8
  if (flags & 0x000001) offset += 8
  if (flags & 0x000002) offset += 4
  let defaultDuration: number | null = null
  if (flags & 0x000008) {
    if (offset + 4 > tfhd.dataEnd) return null
    defaultDuration = buffer.readUInt32BE(offset)
  }
  return { trackId, defaultDuration }
}

function parseTfdt(buffer: Buffer, tfdt: IsoBox | undefined): number | null {
  if (!tfdt || tfdt.dataStart + 8 > tfdt.dataEnd) return null
  return buffer[tfdt.dataStart] === 1
    ? readUInt64BE(buffer, tfdt.dataStart + 4)
    : buffer.readUInt32BE(tfdt.dataStart + 4)
}

function parseTrunDuration(
  buffer: Buffer,
  trun: IsoBox,
  defaultSampleDuration: number | null,
): number | null {
  if (trun.dataStart + 8 > trun.dataEnd) return null
  const flags = buffer.readUIntBE(trun.dataStart + 1, 3)
  const sampleCount = buffer.readUInt32BE(trun.dataStart + 4)
  let offset = trun.dataStart + 8
  if (flags & 0x000001) offset += 4
  if (flags & 0x000004) offset += 4
  let duration = 0
  for (let index = 0; index < sampleCount; index += 1) {
    let sampleDuration = defaultSampleDuration
    if (flags & 0x000100) {
      if (offset + 4 > trun.dataEnd) return null
      sampleDuration = buffer.readUInt32BE(offset)
      offset += 4
    }
    if (!sampleDuration || sampleDuration <= 0) return null
    duration += sampleDuration
    if (flags & 0x000200) offset += 4
    if (flags & 0x000400) offset += 4
    if (flags & 0x000800) offset += 4
    if (offset > trun.dataEnd) return null
  }
  return duration > 0 ? duration : null
}

/**
 * Safari/WKWebView MediaRecorder writes fragmented MP4. Some iOS releases set
 * the optional movie/media duration to zero even though each `moof` contains a
 * complete AAC sample timeline. Derive the duration from that timeline rather
 * than rejecting valid TestFlight recordings before transcription.
 */
function deriveIsoBmffAudioDuration(buffer: Buffer): number | undefined {
  const topLevel = readIsoBoxes(buffer)
  if (!isoBox(topLevel, 'ftyp') || !isoBox(topLevel, 'mdat')) return undefined
  const moov = isoBox(topLevel, 'moov')
  if (!moov) return undefined

  let audioTrackId: number | null = null
  let timescale: number | null = null
  for (const trak of childIsoBoxes(buffer, moov).filter((box) => box.type === 'trak')) {
    if (!isIsoAudioTrack(buffer, trak)) continue
    const children = childIsoBoxes(buffer, trak)
    const tkhd = isoBox(children, 'tkhd')
    const mdia = isoBox(children, 'mdia')
    const mdhd = mdia ? isoBox(childIsoBoxes(buffer, mdia), 'mdhd') : undefined
    if (!tkhd || !mdhd) continue
    const header = parseIsoMediaHeader(buffer, mdhd)
    const trackId = parseIsoTrackId(buffer, tkhd)
    if (!header || !trackId) continue
    if (header.durationTicks) return header.durationTicks / header.timescale
    audioTrackId = trackId
    timescale = header.timescale
    break
  }
  if (!audioTrackId || !timescale) return undefined

  const trexDuration = parseTrexDefaults(buffer, moov).get(audioTrackId) ?? null
  let summedTicks = 0
  let earliestBase: number | null = null
  let latestEnd: number | null = null
  for (const moof of topLevel.filter((box) => box.type === 'moof')) {
    for (const traf of childIsoBoxes(buffer, moof).filter((box) => box.type === 'traf')) {
      const children = childIsoBoxes(buffer, traf)
      const tfhd = isoBox(children, 'tfhd')
      if (!tfhd) continue
      const header = parseTfhd(buffer, tfhd)
      if (!header || header.trackId !== audioTrackId) continue
      const defaultDuration = header.defaultDuration ?? trexDuration
      let fragmentTicks = 0
      for (const trun of children.filter((box) => box.type === 'trun')) {
        const ticks = parseTrunDuration(buffer, trun, defaultDuration)
        if (!ticks) return undefined
        fragmentTicks += ticks
      }
      if (fragmentTicks <= 0) continue
      summedTicks += fragmentTicks
      const base = parseTfdt(buffer, isoBox(children, 'tfdt'))
      if (base !== null) {
        earliestBase = earliestBase === null ? base : Math.min(earliestBase, base)
        latestEnd = latestEnd === null ? base + fragmentTicks : Math.max(latestEnd, base + fragmentTicks)
      }
    }
  }
  const timelineTicks = earliestBase !== null && latestEnd !== null
    ? latestEnd - earliestBase
    : summedTicks
  if (!Number.isFinite(timelineTicks) || timelineTicks <= 0) return undefined
  return Math.round((timelineTicks / timescale) * 1_000_000) / 1_000_000
}

function readEbmlVint(buffer: Buffer, offset: number, preserveMarker: boolean): EbmlVint | null {
  if (offset >= buffer.length) return null
  const first = buffer[offset]
  if (first === 0) return null

  let length = 1
  let marker = 0x80
  while (length <= 8 && (first & marker) === 0) {
    length += 1
    marker >>= 1
  }
  if (length > 8 || offset + length > buffer.length) return null

  let value = BigInt(preserveMarker ? first : first & (marker - 1))
  for (let index = 1; index < length; index += 1) {
    value = (value << 8n) | BigInt(buffer[offset + index])
  }

  const unknownValue = (1n << BigInt(7 * length)) - 1n
  const unknown = !preserveMarker && value === unknownValue
  if (!unknown && value > BigInt(Number.MAX_SAFE_INTEGER)) return null
  return {
    length,
    value: unknown ? 0 : Number(value),
    unknown,
  }
}

function readEbmlElement(buffer: Buffer, offset: number, limit: number): EbmlElement | null {
  const id = readEbmlVint(buffer, offset, true)
  if (!id || id.length > 4) return null
  const size = readEbmlVint(buffer, offset + id.length, false)
  if (!size) return null

  const dataStart = offset + id.length + size.length
  if (dataStart > limit) return null
  if (!size.unknown && size.value > limit - dataStart) return null

  return {
    id: id.value,
    start: offset,
    dataStart,
    dataEnd: size.unknown ? limit : dataStart + size.value,
    unknownSize: size.unknown,
  }
}

function readEbmlUnsigned(buffer: Buffer, start: number, end: number): number | null {
  const length = end - start
  if (length < 1 || length > 8) return null

  let value = 0n
  for (let offset = start; offset < end; offset += 1) {
    value = (value << 8n) | BigInt(buffer[offset])
  }
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null
}

function parseWebmTrack(buffer: Buffer, start: number, end: number): WebmTrack | null {
  let offset = start
  let number: number | null = null
  let type: number | null = null
  let codecId: string | undefined
  let defaultDurationSeconds: number | undefined

  while (offset < end) {
    const element = readEbmlElement(buffer, offset, end)
    if (!element) return null

    if (element.id === EBML_ID_TRACK_NUMBER) {
      number = readEbmlUnsigned(buffer, element.dataStart, element.dataEnd)
    } else if (element.id === EBML_ID_TRACK_TYPE) {
      type = readEbmlUnsigned(buffer, element.dataStart, element.dataEnd)
    } else if (element.id === EBML_ID_CODEC_ID) {
      codecId = buffer.toString('utf8', element.dataStart, element.dataEnd)
    } else if (element.id === EBML_ID_DEFAULT_DURATION) {
      const nanoseconds = readEbmlUnsigned(buffer, element.dataStart, element.dataEnd)
      if (nanoseconds && nanoseconds > 0) defaultDurationSeconds = nanoseconds / 1_000_000_000
    }

    if (element.unknownSize) return null
    offset = element.dataEnd
  }

  return number !== null && type !== null ? { number, type, codecId, defaultDurationSeconds } : null
}

function parseWebmTracks(buffer: Buffer, start: number, end: number): WebmTrack[] {
  const tracks: WebmTrack[] = []
  let offset = start

  while (offset < end) {
    const element = readEbmlElement(buffer, offset, end)
    if (!element) break
    if (element.id === EBML_ID_TRACK_ENTRY) {
      const track = parseWebmTrack(buffer, element.dataStart, element.dataEnd)
      if (track) tracks.push(track)
    }
    if (element.unknownSize) break
    offset = element.dataEnd
  }

  return tracks
}

function parseWebmBlock(
  buffer: Buffer,
  start: number,
  end: number,
  clusterTimestamp: number,
): WebmBlock | null {
  const track = readEbmlVint(buffer, start, false)
  if (!track || track.unknown) return null

  const timestampOffset = start + track.length
  const flagsOffset = timestampOffset + 2
  if (flagsOffset >= end) return null

  const relativeTimestamp = buffer.readInt16BE(timestampOffset)
  const lacing = (buffer[flagsOffset] & 0x06) >> 1
  return {
    trackNumber: track.value,
    timestampTicks: clusterTimestamp + relativeTimestamp,
    // Chromium's audio-only MediaRecorder emits unlaced SimpleBlocks. Only
    // expose a packet when its boundary is authoritative; laced payloads need
    // their own frame-size decoding and therefore fail closed below.
    ...(lacing === 0 ? { packetStart: flagsOffset + 1, packetEnd: end } : {}),
  }
}

function parseWebmBlockGroup(
  buffer: Buffer,
  start: number,
  end: number,
  clusterTimestamp: number,
): WebmBlock | null {
  let offset = start
  while (offset < end) {
    const element = readEbmlElement(buffer, offset, end)
    if (!element) return null
    if (element.id === EBML_ID_BLOCK) {
      return parseWebmBlock(buffer, element.dataStart, element.dataEnd, clusterTimestamp)
    }
    if (element.unknownSize) return null
    offset = element.dataEnd
  }
  return null
}

function parseWebmCluster(
  buffer: Buffer,
  start: number,
  end: number,
  unknownSize: boolean,
): { blocks: WebmBlock[]; nextOffset: number } {
  const blocks: WebmBlock[] = []
  let clusterTimestamp = 0
  let offset = start

  while (offset < end) {
    const element = readEbmlElement(buffer, offset, end)
    if (!element) break
    if (unknownSize && MATROSKA_SEGMENT_LEVEL_IDS.has(element.id)) {
      return { blocks, nextOffset: element.start }
    }

    if (element.id === EBML_ID_CLUSTER_TIMESTAMP) {
      clusterTimestamp = readEbmlUnsigned(buffer, element.dataStart, element.dataEnd) ?? 0
    } else if (element.id === EBML_ID_SIMPLE_BLOCK) {
      const block = parseWebmBlock(buffer, element.dataStart, element.dataEnd, clusterTimestamp)
      if (block) blocks.push(block)
    } else if (element.id === EBML_ID_BLOCK_GROUP) {
      const block = parseWebmBlockGroup(buffer, element.dataStart, element.dataEnd, clusterTimestamp)
      if (block) blocks.push(block)
    }

    if (element.unknownSize) break
    offset = element.dataEnd
  }

  return { blocks, nextOffset: unknownSize ? offset : end }
}

function parseOpusPacketDurationSeconds(buffer: Buffer, start: number, end: number): number | null {
  if (start >= end) return null
  const toc = buffer[start]
  const configuration = toc >> 3
  let frameDurationMs: number
  if (configuration >= 16) {
    frameDurationMs = 2.5 * (2 ** (configuration & 0x03))
  } else if (configuration >= 12) {
    frameDurationMs = 10 * (2 ** (configuration & 0x01))
  } else {
    frameDurationMs = [10, 20, 40, 60][configuration & 0x03]
  }

  const frameCode = toc & 0x03
  const frameCount = frameCode === 0 ? 1 : frameCode === 3
    ? (start + 1 < end ? buffer[start + 1] & 0x3f : 0)
    : 2
  const packetDurationMs = frameDurationMs * frameCount
  return packetDurationMs > 0 && packetDurationMs <= 120 ? packetDurationMs / 1000 : null
}

/**
 * Derive duration from Matroska cluster/block timestamps when Chromium omits
 * the optional Info/Duration element. This remains server-authoritative: both
 * the timestamp and Opus packet duration come from the uploaded container.
 */
function deriveWebmTimelineDuration(buffer: Buffer): number | undefined {
  let rootOffset = 0
  let segment: EbmlElement | null = null
  while (rootOffset < buffer.length) {
    const element = readEbmlElement(buffer, rootOffset, buffer.length)
    if (!element) return undefined
    if (element.id === EBML_ID_SEGMENT) {
      segment = element
      break
    }
    if (element.unknownSize) return undefined
    rootOffset = element.dataEnd
  }
  if (!segment) return undefined

  let timecodeScale = 1_000_000
  const tracks: WebmTrack[] = []
  const blocks: WebmBlock[] = []
  let offset = segment.dataStart

  while (offset < segment.dataEnd) {
    const element = readEbmlElement(buffer, offset, segment.dataEnd)
    if (!element) return undefined

    if (element.id === EBML_ID_INFO) {
      let infoOffset = element.dataStart
      while (infoOffset < element.dataEnd) {
        const child = readEbmlElement(buffer, infoOffset, element.dataEnd)
        if (!child) return undefined
        if (child.id === EBML_ID_TIMECODE_SCALE) {
          const parsedScale = readEbmlUnsigned(buffer, child.dataStart, child.dataEnd)
          if (parsedScale && parsedScale > 0) timecodeScale = parsedScale
        }
        if (child.unknownSize) return undefined
        infoOffset = child.dataEnd
      }
    } else if (element.id === EBML_ID_TRACKS) {
      tracks.push(...parseWebmTracks(buffer, element.dataStart, element.dataEnd))
    } else if (element.id === EBML_ID_CLUSTER) {
      const parsed = parseWebmCluster(
        buffer,
        element.dataStart,
        element.dataEnd,
        element.unknownSize,
      )
      blocks.push(...parsed.blocks)
      offset = parsed.nextOffset
      continue
    }

    if (element.unknownSize) break
    offset = element.dataEnd
  }

  const audioTracks = new Map(
    tracks.filter((track) => track.type === 2).map((track) => [track.number, track]),
  )
  if (audioTracks.size === 0) return undefined

  let durationSeconds = 0
  for (const block of blocks) {
    const track = audioTracks.get(block.trackNumber)
    if (!track || block.timestampTicks < 0) continue

    let packetDuration = track.defaultDurationSeconds
    if (
      track.codecId?.toUpperCase() === 'A_OPUS'
      && block.packetStart !== undefined
      && block.packetEnd !== undefined
    ) {
      packetDuration = parseOpusPacketDurationSeconds(buffer, block.packetStart, block.packetEnd)
        ?? packetDuration
    }
    if (!packetDuration || packetDuration <= 0) continue

    const timestampSeconds = block.timestampTicks * timecodeScale / 1_000_000_000
    durationSeconds = Math.max(durationSeconds, timestampSeconds + packetDuration)
  }

  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return undefined
  return Math.round(durationSeconds * 1_000_000) / 1_000_000
}

export type InspectedAudioDuration = {
  seconds: number
  billableMinutes: number
}

/**
 * Protected Surface — MTG-003/MTG-008 (`docs/spec/meeting-capture-bots.md`).
 * Regression test: `lib/meetings/audioDuration.test.ts`.
 *
 * Read duration from the uploaded container before any paid transcription call.
 * Electron WebM may omit Info/Duration, so derive it from media block timestamps;
 * client timestamps remain transcript offsets and never billing authority.
 */
export async function inspectAudioDuration(
  audioBuffer: Buffer,
  mimeType?: string,
): Promise<InspectedAudioDuration> {
  let duration: number | undefined
  try {
    const bytes = new Uint8Array(audioBuffer.buffer, audioBuffer.byteOffset, audioBuffer.byteLength)
    const metadata = await parseBuffer(
      bytes,
      { mimeType: mimeType || undefined, size: audioBuffer.byteLength },
      { duration: true, skipCovers: true },
    )
    duration = metadata.format.duration
    if (
      (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0)
      && metadata.format.container?.toLowerCase().startsWith('ebml/')
      && metadata.format.hasAudio
    ) {
      duration = deriveWebmTimelineDuration(audioBuffer)
    }
    if (
      (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0)
      && metadata.format.hasAudio
    ) {
      duration = deriveIsoBmffAudioDuration(audioBuffer)
    }
  } catch (error) {
    // Some music-metadata/file-type combinations classify Electron's
    // audio-only container as video/webm and reject it before the Matroska
    // parser runs. The raw EBML walk below still validates Tracks + Opus media
    // blocks and derives duration from their server-received timestamps.
    duration = deriveWebmTimelineDuration(audioBuffer)
      ?? deriveIsoBmffAudioDuration(audioBuffer)
    if (!duration) {
      throw new MeetingError('AUDIO_DURATION_UNREADABLE', 'Could not verify the audio segment duration', {
        cause: error instanceof Error ? error.message : String(error),
      })
    }
  }

  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    throw new MeetingError('AUDIO_DURATION_UNREADABLE', 'Could not verify the audio segment duration')
  }
  if (duration > MAX_TRANSCRIPTION_SEGMENT_SECONDS) {
    throw new MeetingError(
      'AUDIO_SEGMENT_TOO_LONG',
      `Audio segments must be ${MAX_TRANSCRIPTION_SEGMENT_SECONDS} seconds or shorter`,
      { durationSeconds: duration, maximumSeconds: MAX_TRANSCRIPTION_SEGMENT_SECONDS },
    )
  }

  return {
    seconds: duration,
    billableMinutes: Math.max(1, Math.ceil(duration / 60)),
  }
}
