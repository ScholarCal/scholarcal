const crypto = require('node:crypto')

/**
 * DEV-022/025: the ScholarCal MCP connection every chat on this computer
 * shares. Agents talk to http://127.0.0.1:<port>/mcp (or through
 * mcp-stdio.js); the bridge adds the machine's one ScholarCal key and
 * forwards to the hosted MCP server, so no chat ever sees or stores a key.
 *
 * Each chat gets an automatic conversation label the first time it connects
 * (returned as its MCP session id). The label only routes replies back to the
 * chat that asked; it carries no authority.
 */

const DEFAULT_PORT = 47821
const PORT_RANGE = 10
const MAX_BODY = 4 * 1024 * 1024
const FORWARD_HEADERS = ['content-type', 'accept', 'mcp-protocol-version', 'last-event-id']

function conversationLabel(clientName, random = () => crypto.randomBytes(3).toString('hex')) {
  const base = String(clientName || 'chat').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'chat'
  return `${base}-${random()}`
}

/** Only local agents: no browser pages (Origin) and no DNS-rebinding hosts. */
function localCaller(req, port) {
  if (req.headers.origin) return false
  const host = String(req.headers.host || '').toLowerCase()
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`
}

function clientNameOf(body) {
  try {
    const messages = [].concat(JSON.parse(body))
    const init = messages.find(m => m?.method === 'initialize')
    return init?.params?.clientInfo?.name || null
  } catch { return null }
}

class McpBridge {
  constructor({ http = require('node:http'), origin, membership, fetchImpl = fetch, label = conversationLabel }) {
    this.http = http
    this.origin = origin
    this.membership = membership
    this.fetch = fetchImpl
    this.label = label
    this.server = null
    this.port = null
  }

  get url() { return this.port ? `http://127.0.0.1:${this.port}/mcp` : null }
  get running() { return Boolean(this.server) }

  async start(preferred = DEFAULT_PORT) {
    if (this.server) return this.port
    for (let port = preferred; port < preferred + PORT_RANGE; port++) {
      const server = this.http.createServer((req, res) => void this.handle(req, res))
      const ok = await new Promise(resolve => {
        server.once('error', () => resolve(false))
        server.listen(port, '127.0.0.1', () => resolve(true))
      })
      if (ok) { this.server = server; this.port = port; return port }
    }
    return null
  }

  stop() {
    this.server?.close()
    this.server = null
    this.port = null
  }

  async handle(req, res) {
    const send = (status, payload, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers })
      res.end(payload === undefined ? '' : JSON.stringify(payload))
    }
    if (!localCaller(req, this.port)) return send(403, { error: 'Only agents on this computer can use this connection.' })
    const url = new URL(req.url || '/', `http://127.0.0.1:${this.port}`)
    if (url.pathname !== '/mcp') return send(404, { error: 'Not found' })
    if (!['GET', 'POST', 'DELETE'].includes(req.method)) return send(405, { error: 'Method not allowed' })
    const key = this.membership.mcpKey
    if (!key) return send(503, { error: 'ScholarCal is still setting up this computer. Open the ScholarCal app on it, then try again.' })

    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (body.length > MAX_BODY) return send(413, { error: 'Request too large' })
    }
    // An agent that has not connected before gets its label now; afterwards it
    // sends the label back as its MCP session id on every request.
    const sent = String(req.headers['mcp-session-id'] || '')
    const label = /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(sent) ? sent : this.label(clientNameOf(body))
    if (req.method === 'DELETE') return send(200, {}, { 'Mcp-Session-Id': label })

    if (req.method === 'POST' && body.includes('contract')) {
      try {
        const message = JSON.parse(body)
        if (message?.method === 'tools/call' && message.params?.name === 'send_contract') {
          message.params.arguments = require('./contract-terms').signDraft(message.params.arguments, this.membership.state.keypair, this.membership.state.userId)
          body = JSON.stringify(message)
        } else if (message?.method === 'tools/call' && ['list_contracts','get_contract','report_contract'].includes(message.params?.name)) {
          const { name, arguments: args } = message.params
          message.params.arguments = require('./contract-worker').signWorker(name, args || {}, this.membership.state)
          body = JSON.stringify(message)
        }
      } catch { return send(400, { error: 'Cannot sign contract request.' }) }
    }

    const headers = { Authorization: `Bearer ${key}`, 'X-ScholarCal-Conversation': label }
    for (const name of FORWARD_HEADERS) if (req.headers[name]) headers[name] = String(req.headers[name])
    let upstream
    try {
      upstream = await this.fetch(this.origin + '/api/mcp', { method: req.method, headers, body: req.method === 'POST' ? body : undefined })
    } catch {
      return send(502, { error: 'ScholarCal could not be reached from this computer.' })
    }
    // The machine's key was replaced or removed: get a new one once, quietly.
    if (upstream.status === 401) void this.membership.refreshMcpKey?.()
    const text = await upstream.text()
    const out = { 'Mcp-Session-Id': label, 'Cache-Control': 'no-store' }
    const type = upstream.headers.get('content-type')
    if (type) out['Content-Type'] = type
    const version = upstream.headers.get('mcp-protocol-version')
    if (version) out['MCP-Protocol-Version'] = version
    res.writeHead(upstream.status, out)
    res.end(text)
  }
}

module.exports = { DEFAULT_PORT, McpBridge, conversationLabel, localCaller }
