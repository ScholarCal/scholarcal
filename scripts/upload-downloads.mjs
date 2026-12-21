// Upload desktop/mobile installers from public/downloads/ to Vercel Blob.
// Public, stable URLs (no random suffix) so /downloads/<file> can 307-redirect
// to <DOWNLOADS_CDN_URL>/<file>. Re-run after each release build.
//
//   BLOB_READ_WRITE_TOKEN=... node scripts/upload-downloads.mjs
//
// Then set DOWNLOADS_CDN_URL (printed at the end) in Vercel + .env.local.
import { put } from '@vercel/blob'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const token = process.env.BLOB_READ_WRITE_TOKEN
if (!token) {
  console.error('Set BLOB_READ_WRITE_TOKEN (from the Vercel Blob store).')
  process.exit(1)
}

const dir = 'public/downloads'
const files = readdirSync(dir).filter(
  (f) => /\.(dmg|zip|exe|deb|AppImage)$/.test(f) || f === 'SHA256SUMS',
)

if (files.length === 0) {
  console.error(`No installer files found in ${dir}.`)
  process.exit(1)
}

let base = null
for (const f of files) {
  const data = readFileSync(join(dir, f))
  const { url } = await put(f, data, {
    access: 'public',
    token,
    addRandomSuffix: false, // exact pathname → predictable URL
    allowOverwrite: true, // re-uploads on new releases replace the old file
    multipart: true, // reliable for the 70–107 MB binaries
  })
  console.log(`${f}  ->  ${url}`)
  if (!base) base = url.slice(0, url.lastIndexOf('/'))
}

console.log(`\n${files.length} files uploaded.`)
console.log(`DOWNLOADS_CDN_URL=${base}`)
