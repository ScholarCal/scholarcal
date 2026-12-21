// DEV-040: what the real `sudo` runs when, and only when, it needs the admin
// password for a command the owner approved. It fetches the password from the
// companion with a pass that works once, for that one run. A command that
// needs no password never causes this to run, so the password never moves.
const net = require('node:net')

const socketPath = process.env.SCHOLARCAL_ADMIN_SOCKET
const pass = process.env.SCHOLARCAL_ADMIN_PASS
if (!socketPath || !pass) process.exit(1)

let buffer = ''
const socket = net.connect(socketPath)
socket.setEncoding('utf8')
socket.on('connect', () => socket.write(JSON.stringify({ pass }) + '\n'))
socket.on('data', chunk => { buffer += chunk })
socket.on('error', () => process.exit(1))
socket.on('close', () => {
  let message = null
  try { message = JSON.parse(buffer.slice(0, buffer.indexOf('\n'))) } catch {}
  if (typeof message?.password !== 'string') process.exit(1)
  process.stdout.write(Buffer.from(message.password, 'base64').toString() + '\n', () => process.exit(0))
})
