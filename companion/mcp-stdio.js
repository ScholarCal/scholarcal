// DEV-025: ScholarCal for agents that start MCP servers as a command (Claude
// Desktop, Codex). Run by the companion's own executable in Node mode
// (ELECTRON_RUN_AS_NODE=1); it relays newline-delimited JSON-RPC between
// stdin/stdout and the companion's local bridge. It holds no key.
const http = require('node:http')

const port = Number(process.env.SCHOLARCAL_MCP_PORT || 47821)
let session = ''
let queue = Promise.resolve()

function post(line) {
  return new Promise(resolve => {
    const req = http.request({
      host: '127.0.0.1', port, path: '/mcp', method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(session ? { 'Mcp-Session-Id': session } : {}),
      },
    }, res => {
      if (res.headers['mcp-session-id']) session = String(res.headers['mcp-session-id'])
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, text }))
    })
    req.on('error', () => resolve({ status: 0, text: '' }))
    req.end(line)
  })
}

function reply(message, status, text) {
  let id = null
  try { id = JSON.parse(message).id ?? null } catch {}
  if (id === null) return // notifications get no answer
  const error = status === 0
    ? 'The ScholarCal companion is not running on this computer. Open ScholarCal, then try again.'
    : (() => { try { return JSON.parse(text).error } catch { return 'ScholarCal could not answer.' } })()
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: String(error) } }) + '\n')
}

function handle(line) {
  queue = queue.then(async () => {
    const { status, text } = await post(line)
    if (status >= 200 && status < 300 && text.trim()) {
      // Event-stream answers carry JSON in data: lines.
      const body = text.trimStart().startsWith('event:') || text.trimStart().startsWith('data:')
        ? text.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n')
        : text.trim()
      for (const part of body.split('\n').filter(Boolean)) process.stdout.write(part + '\n')
    } else if (!(status >= 200 && status < 300)) reply(line, status, text)
  })
}

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  buffer += chunk
  let index
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (line) handle(line)
  }
})
process.stdin.on('end', () => { void queue.then(() => process.exit(0)) })
