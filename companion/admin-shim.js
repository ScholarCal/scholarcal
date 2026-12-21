// DEV-040: the `sudo` an agent job finds first on its PATH while admin steps
// are allowed on this computer. Run by the companion's own executable in Node
// mode. It hands the command to the companion, which asks the owner and, on
// their yes, runs it. It holds no password and no key.
const fs = require('node:fs')
const net = require('node:net')
const { spawnSync } = require('node:child_process')

const socketPath = process.env.SCHOLARCAL_ADMIN_SOCKET
const token = process.env.SCHOLARCAL_ADMIN_TOKEN
const realSudo = process.env.SCHOLARCAL_REAL_SUDO || '/usr/bin/sudo'
const argv = process.argv.slice(2)

/** Outside a ScholarCal job, or with the companion gone, this is the ordinary sudo. */
function ordinary() {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const result = spawnSync(realSudo, argv, { stdio: 'inherit', env })
  process.exit(result.status ?? 1)
}

/** True when something was piped or redirected into this sudo, so the command must get it. */
function hasInput() {
  try { const stat = fs.fstatSync(0); return stat.isFIFO() || stat.isFile() || stat.isSocket() } catch { return false }
}

/** Leaves only after everything already written has gone out. */
function leave(code) {
  process.stdout.write('', () => process.stderr.write('', () => process.exit(code)))
}

if (!socketPath || !token) ordinary()
else {
  let buffer = ''
  let exit = null
  let connected = false
  const input = hasInput()
  const socket = net.connect(socketPath)
  const send = message => socket.write(JSON.stringify(message) + '\n')
  socket.setEncoding('utf8')
  socket.on('connect', () => {
    connected = true
    process.stderr.write('ScholarCal is asking the owner to approve this admin command. Waiting for their answer...\n')
    send({ token, argv, cwd: process.cwd(), input })
    if (!input) return
    // What the job pipes in goes to the command, never to the password check.
    process.stdin.on('data', chunk => { if (!send({ in: chunk.toString('base64') })) { process.stdin.pause(); socket.once('drain', () => process.stdin.resume()) } })
    process.stdin.on('end', () => send({ inEnd: true }))
    process.stdin.on('error', () => send({ inEnd: true }))
  })
  socket.on('data', chunk => {
    buffer += chunk
    let end
    while ((end = buffer.indexOf('\n')) >= 0) {
      let message = null
      try { message = JSON.parse(buffer.slice(0, end)) } catch {}
      buffer = buffer.slice(end + 1)
      if (typeof message?.out === 'string') process.stdout.write(Buffer.from(message.out, 'base64'))
      if (typeof message?.err === 'string') process.stderr.write(Buffer.from(message.err, 'base64'))
      if (Number.isInteger(message?.exit)) exit = message.exit
    }
  })
  socket.on('error', () => { if (!connected) ordinary() })
  socket.on('close', () => { if (connected) leave(exit ?? 1) })
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => { socket.destroy(); process.exit(143) })
}
