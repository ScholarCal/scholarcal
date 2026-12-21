import { createRequire } from 'node:module'
import { request } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { McpBridge, conversationLabel } = load('./mcp-bridge.js')

const bridges: any[] = []
afterEach(() => { bridges.splice(0).forEach((b) => b.stop()) })

function call(port: number, { method = 'POST', body = '', headers = {} as Record<string, string> } = {}) {
  return new Promise<{ status: number; headers: Record<string, any>; text: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/mcp', method, headers: { 'Content-Type': 'application/json', Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

async function bridge(mcpKey: string | null = 'sc-machine-key') {
  const upstream = vi.fn(async (_url?: string, _init?: any) => new Response('{"jsonrpc":"2.0","id":1,"result":{}}', { status: 200, headers: { 'Content-Type': 'application/json' } }))
  const membership = { mcpKey, refreshMcpKey: vi.fn() }
  const b = new McpBridge({ origin: 'https://scholarcal.com', membership, fetchImpl: upstream })
  bridges.push(b)
  const port = await b.start(48821 + Math.floor(Math.random() * 1000))
  return { b, port, upstream, membership }
}

const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'Claude Code' } } })

describe('companion MCP bridge (DEV-022, DEV-025)', () => {
  it('TC-DEV-025-CMP-01: adds the machine key and the chat label; the chat never sends or sees a key', async () => {
    const { port, upstream } = await bridge()
    const first = await call(port, { body: init })
    expect(first.status).toBe(200)
    const label = first.headers['mcp-session-id']
    expect(label).toMatch(/^claude-code-[0-9a-f]{6}$/)
    expect(first.text).not.toContain('sc-machine-key')
    const [url, sent] = upstream.mock.calls[0] as any
    expect(url).toBe('https://scholarcal.com/api/mcp')
    expect(sent.headers).toMatchObject({ Authorization: 'Bearer sc-machine-key', 'X-ScholarCal-Conversation': label })
    // The same chat keeps its label; a new chat gets a new one.
    await call(port, { body: '{"jsonrpc":"2.0","id":2,"method":"tools/list"}', headers: { 'Mcp-Session-Id': label } })
    expect((upstream.mock.calls[1] as any)[1].headers['X-ScholarCal-Conversation']).toBe(label)
    const other = await call(port, { body: init })
    expect(other.headers['mcp-session-id']).not.toBe(label)
  })

  it('TC-DEV-025-CMP-02: refuses web pages and rebound host names', async () => {
    const { port, upstream } = await bridge()
    expect((await call(port, { body: init, headers: { Origin: 'https://evil.example' } })).status).toBe(403)
    expect((await call(port, { body: init, headers: { Host: 'evil.example:' + port } })).status).toBe(403)
    expect(upstream).not.toHaveBeenCalled()
  })

  it('TC-DEV-025-CMP-03: before the machine has its key the chat is told what to do, and a refused key is renewed', async () => {
    const waiting = await bridge(null)
    const res = await call(waiting.port, { body: init })
    expect(res.status).toBe(503)
    expect(JSON.parse(res.text).error).toMatch(/Open the ScholarCal app/)
    const { port, upstream, membership } = await bridge()
    upstream.mockResolvedValueOnce(new Response('{"error":"revoked"}', { status: 401 }))
    expect((await call(port, { body: init })).status).toBe(401)
    expect(membership.refreshMcpKey).toHaveBeenCalled()
  })

  it('TC-DEV-022-CMP-01: labels come from the client name and carry nothing else', () => {
    expect(conversationLabel('Claude Code', () => 'abc123')).toBe('claude-code-abc123')
    expect(conversationLabel('<script>alert(1)</script>', () => 'abc123')).toBe('script-alert-1-script-abc123')
    expect(conversationLabel(null, () => 'abc123')).toBe('chat-abc123')
  })
})

describe('stdio relay for apps that start MCP servers as a command (DEV-025)', () => {
  it('TC-DEV-025-CMP-04: relays JSON-RPC lines through the bridge and keeps one label per chat', async () => {
    const { spawn } = await import('node:child_process')
    const { port, upstream } = await bridge()
    upstream.mockImplementation(async (_url?: string, init?: any) => {
      const msg = JSON.parse(init.body)
      if (msg.id === undefined) return new Response(null, { status: 202 })
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { ok: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })
    const child = spawn(process.execPath, [new URL('./mcp-stdio.js', import.meta.url).pathname], { env: { ...process.env, SCHOLARCAL_MCP_PORT: String(port) } })
    const lines: string[] = []
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => lines.push(...chunk.split('\n').filter(Boolean)))
    child.stdin.write(init + '\n')
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    child.stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n')
    child.stdin.end()
    await new Promise((resolve) => child.on('exit', resolve))
    expect(lines.map((l) => JSON.parse(l).id)).toEqual([1, 2])
    const labels = upstream.mock.calls.map((c: any) => c[1].headers['X-ScholarCal-Conversation'])
    expect(new Set(labels).size).toBe(1)
    expect(labels[0]).toMatch(/^claude-code-/)
  })

  it('TC-DEV-025-CMP-05: with the companion closed the agent gets a plain-words error, not silence', async () => {
    const { spawn } = await import('node:child_process')
    const child = spawn(process.execPath, [new URL('./mcp-stdio.js', import.meta.url).pathname], { env: { ...process.env, SCHOLARCAL_MCP_PORT: '1' } })
    let out = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { out += chunk })
    child.stdin.end(init + '\n')
    await new Promise((resolve) => child.on('exit', resolve))
    expect(JSON.parse(out.trim()).error.message).toMatch(/companion is not running/)
  })
})

it('TC-TCT-001-CMP signs send_contract with the device key and forwards only the proof', async () => {
  const { port, upstream, membership } = await bridge()
  const keypair = load('./device.js').generateDeviceKeypair()
  Object.assign(membership, { state: { keypair, userId: 'sender' } })
  const input = { recipient_user_id: 'recipient', contract_request_id: 'request',
    terms: { task: 'Review', deliverable: 'Notes', return_method: 'report_text' } }
  const body = JSON.stringify({ method: 'tools/call', params: { name: 'send_contract', arguments: input } })
  expect((await call(port, { body })).status).toBe(200)
  const sent = upstream.mock.calls[0][1].body
  expect(JSON.parse(sent).params.arguments.device_signature).toHaveLength(86)
  expect(sent).not.toContain(keypair.privateKey)
})

it('TCT-012/014 signs the exact claim, list, progress, question and delivery requests',async()=>{
 const {verifyPop}=await import('../lib/claw/pop')
 const {port,upstream,membership}=await bridge()
 const keypair=load('./device.js').generateDeviceKeypair()
 const id='11111111-1111-4111-8111-111111111111'
 Object.assign(membership,{state:{keypair,deviceId:id}})
 const base='/api/public/v1/contracts'
 const writes={revision:2,contract_request_id:id}
 const cases=[
  ['list_contracts',{role:'received',state:'accepted'},base+'?role=received&state=accepted',''],
  ['get_contract',{id},base+'/'+id,''],
  ['get_contract',{id,...writes,claim:true},base+'/'+id+'?claim=true&revision=2&contract_request_id='+id,''],
  ...['progress','question','deliver'].map(kind=>['report_contract',{id,kind,...writes,body:'Result'},base+'/'+id+'/report',
   JSON.stringify({body:'Result',contract_request_id:id,kind,revision:2})]),
 ] as const
 for(const [name,args,path,raw] of cases){
   const body=JSON.stringify({method:'tools/call',params:{name,arguments:args}})
   expect((await call(port,{body})).status).toBe(200)
   const sent=upstream.mock.calls.at(-1)![1].body
   expect(sent).not.toContain(keypair.privateKey)
   const proof=JSON.parse(sent).params.arguments.device_proof
   const verify=(pathWithQuery:string)=>verifyPop({method:raw?'POST':'GET',pathWithQuery,rawBody:String(raw),
    agentPublicKey:keypair.publicKey,timestamp:proof['X-Claw-Timestamp'],nonce:proof['X-Claw-Nonce'],
    bodySha256Header:proof['X-Claw-Body-Sha256'],proof:proof['X-Claw-Proof']})
   expect(verify(String(path)).ok).toBe(true)
   expect(verify(path+'x').ok).toBe(false)
 }
})
