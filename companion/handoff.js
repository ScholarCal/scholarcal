const { createHash, randomBytes } = require('node:crypto')

// PKCE (RFC 7636, S256) for the desktop-to-companion sign-in handoff. The
// verifier stays in the companion process; only the challenge goes to the
// desktop app, which asks the server for a code bound to it.
function createPkcePair() {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

// Newline-delimited messages over the launch pipe, each capped in size.
function lineReader(stream, limit = 2048) {
  let buffer = ''
  let ended = false
  const lines = []
  const waiters = []
  const flush = () => {
    while (waiters.length && (lines.length || ended)) waiters.shift()(lines.length ? lines.shift() : null)
  }
  const finish = () => {
    if (!ended && buffer.trim()) lines.push(buffer)
    buffer = ''
    ended = true
    flush()
  }
  stream.setEncoding?.('utf8')
  stream.on('data', chunk => {
    if (ended) return
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      lines.push(buffer.slice(0, index))
      buffer = buffer.slice(index + 1)
    }
    if (buffer.length > limit || lines.some(line => line.length > limit)) {
      lines.length = 0
      buffer = ''
      ended = true
      stream.destroy?.()
    }
    flush()
  })
  stream.on('end', finish)
  stream.on('error', finish)
  stream.on('close', finish)
  return function next(timeoutMs) {
    return new Promise(resolve => {
      if (lines.length || ended) return resolve(lines.length ? lines.shift() : null)
      let timer
      const waiter = value => { clearTimeout(timer); resolve(value) }
      waiters.push(waiter)
      if (timeoutMs) timer = setTimeout(() => {
        const index = waiters.indexOf(waiter)
        if (index >= 0) waiters.splice(index, 1)
        resolve(null)
      }, timeoutMs)
    })
  }
}

const parse = line => { try { return JSON.parse(line) } catch { return null } }

// The PKCE exchange with the desktop app over the launch pipe: send the
// challenge, receive the code. The verifier stays in this process.
async function exchangeWithDesktop({ userId, issuedAt }, next, write) {
  const { verifier, challenge } = createPkcePair()
  write(JSON.stringify({ challenge }) + '\n')
  const code = parse(await next(60_000))?.code
  if (typeof code !== 'string' || typeof userId !== 'string') throw new Error('Sign-in handoff failed')
  return { userId, issuedAt, code, verifier }
}

// Local endpoint of the running companion. A new handoff first asks it to
// settle any recording; only then is the 60-second code minted, so a slow
// save can never outlive the code.
function handoffSocketPath(profile, platform = process.platform) {
  if (platform === 'win32') {
    return '\\\\.\\pipe\\scholarcal-companion-' + createHash('sha256').update(profile).digest('hex').slice(0, 24)
  }
  return require('node:path').join(profile, 'handoff.sock')
}

function serveHandoff({ net, socketPath, prepare, deliver }) {
  if (!socketPath.startsWith('\\\\.\\pipe\\')) { try { require('node:fs').unlinkSync(socketPath) } catch {} }
  const server = net.createServer(socket => {
    socket.on('error', () => {})
    const next = lineReader(socket)
    void (async () => {
      const request = parse(await next(10_000))
      if (typeof request?.prepare !== 'string') return socket.destroy()
      // 'skip': already signed in to that account; 'ready': any recording is settled.
      const state = await prepare(request.prepare)
      if (state !== 'ready') return socket.end(JSON.stringify({ skip: true }) + '\n')
      socket.write(JSON.stringify({ ready: true }) + '\n')
      const handoff = parse(await next(120_000))
      socket.end()
      if (handoff?.userId === request.prepare && typeof handoff.code === 'string' && typeof handoff.verifier === 'string') {
        deliver({ userId: handoff.userId, issuedAt: handoff.issuedAt, code: handoff.code, verifier: handoff.verifier })
      }
    })().catch(() => socket.destroy())
  })
  server.on('error', () => {})
  server.listen(socketPath)
  return server
}

// Run by a pair launch that found a companion already running. Returns false
// when that companion is already signed in to the account (nothing to mint).
async function handoffToRunningCompanion({ net, socketPath, userId, issuedAt, next, write, settleTimeoutMs = 30 * 60_000 }) {
  const socket = net.connect(socketPath)
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Companion not reachable')), 10_000)
    socket.once('connect', () => { clearTimeout(timer); resolve() })
    socket.once('error', error => { clearTimeout(timer); reject(error) })
  })
  socket.on('error', () => {})
  const reply = lineReader(socket)
  socket.write(JSON.stringify({ prepare: userId }) + '\n')
  // The user may be deciding whether to retry or discard an unsaved recording.
  const answer = parse(await reply(settleTimeoutMs))
  if (answer?.skip) { write(JSON.stringify({ skip: true }) + '\n'); socket.end(); return false }
  if (!answer?.ready) { socket.destroy(); throw new Error('Companion did not settle') }
  const payload = await exchangeWithDesktop({ userId, issuedAt }, next, write)
  await new Promise(resolve => { socket.once('close', resolve); socket.end(JSON.stringify(payload) + '\n') })
  return true
}

module.exports = { createPkcePair, lineReader, exchangeWithDesktop, handoffSocketPath, serveHandoff, handoffToRunningCompanion }
