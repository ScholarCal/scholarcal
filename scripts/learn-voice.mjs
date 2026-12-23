// Records the Learn voice summaries (LRN-004): one narrator, one quiet music bed.
//   ELEVENLABS_API_KEY=... FFMPEG=/path/to/ffmpeg node scripts/learn-voice.mjs [slug ...]
// With no slug it records every script in lib/learn/voice.ts that has no clip yet.
// Raw takes stay in LEARN_VOICE_CACHE, so remixing does not spend credits again.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { voiceScripts } from '../lib/learn/voice.ts'

const key = process.env.ELEVENLABS_API_KEY
const ffmpeg = process.env.FFMPEG || 'ffmpeg'
const voice = process.env.LEARN_VOICE_ID || 'XrExE9yKIg1WjnnlVkGX'
const cache = process.env.LEARN_VOICE_CACHE || path.join(tmpdir(), 'scholarcal-learn-voice')
const out = path.resolve('public/audio/learn')
mkdirSync(cache, { recursive: true })
mkdirSync(out, { recursive: true })

async function generate(file, route, body) {
  if (existsSync(file)) return file
  if (!key) throw new Error('Set ELEVENLABS_API_KEY to record a new take.')
  const response = await fetch(`https://api.elevenlabs.io${route}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${route} answered ${response.status}: ${(await response.text()).slice(0, 300)}`)
  writeFileSync(file, Buffer.from(await response.arrayBuffer()))
  return file
}

const music = await generate(path.join(cache, 'music.mp3'), '/v1/music', {
  prompt: 'Calm instrumental background for a spoken explainer: soft electric piano, warm pads, light mallets, slow and hopeful, no drums, no vocals, no lead melody that competes with a voice.',
  music_length_ms: 60000,
  force_instrumental: true,
})

const asked = process.argv.slice(2)
const slugs = asked.length ? asked : Object.keys(voiceScripts).filter(slug => !existsSync(path.join(out, `${slug}.mp3`)))
for (const slug of slugs) {
  const text = voiceScripts[slug]
  if (!text) throw new Error(`No voice script for ${slug}`)
  const take = createHash('sha256').update(voice + text).digest('hex').slice(0, 12)
  const speech = await generate(path.join(cache, `${slug}-${take}.mp3`), `/v1/text-to-speech/${voice}`, {
    text, model_id: 'eleven_multilingual_v2',
    voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0.1, use_speaker_boost: true },
  })
  const seconds = 1.2 + statSync(speech).size / 16000 + 2.5 // the take is constant 128 kbit/s
  // Voice starts after 1.2 s and the music stays far below it, then fades with the last words.
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', speech, '-stream_loop', '-1', '-i', music, '-filter_complex',
    '[0:a]aresample=44100,loudnorm=I=-17:TP=-2:LRA=9,aresample=44100,asetpts=N/SR/TB,adelay=1200:all=1,apad=pad_dur=2.5,asplit=2[v][k];' +
    '[1:a]aresample=44100,atrim=start=2,asetpts=N/SR/TB,volume=0.42,afade=t=in:d=1.2[m];' +
    '[m][k]sidechaincompress=threshold=0.06:ratio=2:attack=80:release=600[d];' +
    `[v][d]amix=inputs=2:duration=first:normalize=0,asetpts=N/SR/TB,afade=t=out:st=${(seconds - 2.2).toFixed(2)}:d=2.2[a]`,
    '-map', '[a]', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '80k', '-map_metadata', '-1',
    '-metadata', `title=${slug}`, '-metadata', 'artist=ScholarCal', path.join(out, `${slug}.mp3`)])
  console.log('recorded', slug)
}
