import { z } from 'zod'

// TCT-022. This is the ScholarCal Node's page renderer (src/site.cjs there), kept byte for byte.
// The builder approves the node's preview, so both owners must see exactly that page.
// site.test.tsx pins the output of every theme, style and motif. Change both sides together.
const marker = 'SCHOLARCAL-SITE-V1\n'
const word = (max: number) => z.string().trim().min(1).max(max)
const schema = z
  .object({
    brand: word(56),
    category: word(65),
    headline: word(108),
    intro: word(430),
    theme: z.enum(['forest', 'cobalt', 'ink', 'clay', 'orchid', 'lagoon']),
    style: z.enum(['studio', 'journal', 'modern']),
    motif: z.enum(['summit', 'orbit', 'wave', 'city']),
    callToAction: word(40),
    sectionTitle: word(88),
    footnote: word(190),
    items: z
      .array(z.object({ name: word(53), description: word(280) }).strict())
      .min(2)
      .max(6),
  })
  .strict()

const palette = {
  forest: ['#f5f4e9', '#143f32', '#caeb78', '#398567', '#dce7ca'],
  cobalt: ['#f6f8fc', '#11254a', '#ffda64', '#224ed3', '#cfdefa'],
  ink: ['#181b20', '#faf6f0', '#bdff55', '#44566c', '#2c3543'],
  clay: ['#fff6e8', '#592518', '#fec791', '#c1432c', '#fadecf'],
  orchid: ['#fcf6fa', '#451649', '#ffe780', '#8e49c7', '#f3d9fe'],
  lagoon: ['#eaf9f8', '#043047', '#fcca65', '#027b91', '#bde8e6'],
}
const shapes = {
  summit:
    '<circle cx="347" cy="121" r="71" fill="var(--light)"/><path d="M-20 302 109 118 166 174 238 75 504 385 0 401Z" fill="var(--mid)"/><path d="M0 352 165 199 255 310 351 186 500 325V408H0Z" fill="var(--fg)"/><path d="M-20 383Q89 290 200 367T500 325V410H0" fill="var(--light)"/>',
  orbit:
    '<circle cx="240" cy="200" r="139" fill="var(--mid)"/><circle cx="240" cy="200" r="95" fill="var(--light)"/><g stroke="var(--fg)" stroke-width="5" fill="none" transform="rotate(-34 240 200)"><ellipse cx="240" cy="200" rx="229" ry="55"/><ellipse cx="240" cy="200" rx="229" ry="84"/></g><circle cx="375" cy="41" r="20" fill="var(--fg)"/>',
  wave:
    '<circle cx="193" cy="154" r="107" fill="var(--light)"/>' +
    Array.from(
      { length: 12 },
      (_, i) =>
        '<path d="M-45 ' +
        (210 + i * 18) +
        'c190 -194 291 159 570 -112" stroke="' +
        (i % 3 ? 'var(--mid)' : 'var(--fg)') +
        '" stroke-width="13" fill="none"/>'
    ).join(''),
  city:
    '<circle cx="305" cy="95" r="61" fill="var(--light)"/><path fill="var(--mid)" d="M0 405V165h76v82h45V57h51v205h100V126h130v80h80v199Z"/><path d="M0 407V310h131V185h82v-56h27v193h108V173h37v190h95v44Z" fill="var(--fg)"/>' +
    Array.from(
      { length: 9 },
      (_, i) =>
        '<rect x="' +
        (146 + (i % 3) * 21) +
        '" y="' +
        (214 + Math.floor(i / 3) * 31) +
        '" width="10" height="17" fill="var(--light)"/>'
    ).join(''),
}
const esc = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

function render(x: z.infer<typeof schema>) {
  const [bg, fg, light, mid, tint] = palette[x.theme]
  const art =
    '<svg viewBox="0 0 480 400" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">' +
    shapes[x.motif] +
    '</svg>'
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;; form-action &apos;none&apos;">' +
    '<title>' +
    esc(x.brand) +
    '</title><style>:root{--bg:' +
    bg +
    ';--fg:' +
    fg +
    ';--light:' +
    light +
    ';--mid:' +
    mid +
    ';--tint:' +
    tint +
    '}' +
    '*{box-sizing:border-box}body{background:var(--bg);color:var(--fg);margin:auto;padding:0 clamp(20px,6vw,109px);max-width:1540px;font:17px/1.55 Arial,sans-serif;overflow-wrap:anywhere}header,footer{display:flex;gap:1rem;flex-wrap:wrap;align-items:center;justify-content:space-between;padding:28px 0;border-bottom:1px solid var(--fg)}header b{font-size:24px;letter-spacing:-.055em}header i{display:inline-block;width:17px;height:17px;border-radius:50% 50% 0;background:var(--mid);margin-right:10px}small{letter-spacing:.1em;font-size:12px;text-transform:uppercase;font-weight:bold}' +
    'main{display:grid;grid-template-columns:1.1fr 1fr;align-items:center;gap:5%;padding:7vw 0}h1,h2,h3{line-height:1.04;letter-spacing:-.056em;text-wrap:balance;margin:0}h1{font-size:clamp(40px,5.7vw,91px)}h2{font-size:clamp(31px,4vw,60px);margin-bottom:32px}h3{font-size:26px}p{max-width:58ch}main p{font-size:clamp(17px,1.55vw,23px)}a{display:inline-block;border-radius:50px;text-decoration:none;background:var(--fg);color:var(--bg);padding:14px 24px;margin-top:14px}a:hover{opacity:.8}svg{width:100%;display:block;background:var(--tint);border-radius:23px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr));gap:16px}article{padding:28px;background:var(--tint);border-radius:20px}article small{display:block;padding-bottom:30px}footer{border-top:1px solid var(--fg);border-bottom:none;margin-top:7vw;font-size:15px}' +
    '.journal h1,.journal h2,.journal h3{font-family:Georgia,serif;font-weight:400}.journal svg{border-radius:50% 50% 4px 4px}.journal article,.studio article{border-top:2px solid;border-radius:0;background:transparent;padding:20px 0}.studio h1{text-transform:uppercase}.studio svg,.studio a{border-radius:0}.studio main{display:flex;flex-direction:row-reverse;gap:5%}.studio main>div,.studio main>svg{width:47.5%}' +
    '@media(max-width:750px){main,.studio main{display:flex;flex-direction:column;gap:32px;align-items:start;padding:52px 0}.studio main>div,.studio main>svg{width:100%}article{padding:22px}footer{margin-top:55px}}</style></head>' +
    '<body class="' +
    x.style +
    '"><header><b><i></i>' +
    esc(x.brand) +
    '</b><small>' +
    esc(x.category) +
    '</small></header><main><div><h1>' +
    esc(x.headline) +
    '</h1><p>' +
    esc(x.intro) +
    '</p><a href="#details">' +
    esc(x.callToAction) +
    ' &nbsp; ↓</a></div>' +
    art +
    '</main><section id="details"><h2>' +
    esc(x.sectionTitle) +
    '</h2><div class="grid">' +
    x.items
      .map(
        (it, i) =>
          '<article><small>0' +
          (i + 1) +
          '</small><h3>' +
          esc(it.name) +
          '</h3><p>' +
          esc(it.description) +
          '</p></article>'
      )
      .join('') +
    '</div></section><footer><b>' +
    esc(x.brand) +
    '</b><span>' +
    esc(x.footnote) +
    '</span></footer></body></html>'
  )
}

export function siteDocument(body: string): string | null {
  if (body.length > 4000 || !body.startsWith(marker)) return null
  let raw: unknown
  try {
    raw = JSON.parse(body.slice(marker.length))
  } catch {
    return null
  }
  const parsed = schema.safeParse(raw)
  return parsed.success ? render(parsed.data) : null
}
