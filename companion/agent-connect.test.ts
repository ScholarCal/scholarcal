import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const load = createRequire(import.meta.url)
const { AgentConnector, ClaudeCodeTarget, ClaudeDesktopTarget, CodexTarget, MARKER, describeResults } = load('./agent-connect.js')

const home = () => mkdtempSync(join(tmpdir(), 'scholarcal-home-'))
const options = { url: 'http://127.0.0.1:47821/mcp', port: 47821, execPath: '/Applications/ScholarCal.app/Contents/MacOS/ScholarCal' }

describe('Connect agents on this computer (DEV-025, DEV-026)', () => {
  it('TC-DEV-026-01: Claude desktop gets a key-free stdio entry; its other servers stay', async () => {
    const h = home()
    const dir = join(h, 'Library', 'Application Support', 'Claude')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'claude_desktop_config.json'), JSON.stringify({ mcpServers: { github: { command: 'gh-mcp' } }, theme: 'dark' }))
    const target = new ClaudeDesktopTarget({ fs, home: h, platform: 'darwin' })
    expect(target.connect(options)).toBe('added')
    const config = JSON.parse(readFileSync(join(dir, 'claude_desktop_config.json'), 'utf8'))
    expect(config.mcpServers.github).toEqual({ command: 'gh-mcp' })
    expect(config.theme).toBe('dark')
    expect(config.mcpServers.scholarcal).toMatchObject({ command: options.execPath, env: { ELECTRON_RUN_AS_NODE: '1', SCHOLARCAL_MCP_PORT: '47821' } })
    expect(config.mcpServers.scholarcal.args[0]).toMatch(/mcp-stdio\.js$/)
    expect(JSON.stringify(config)).not.toMatch(/sc-[0-9a-f]{8}/)
    expect(target.connect(options)).toBe('connected')
    target.disconnect()
    expect(JSON.parse(readFileSync(join(dir, 'claude_desktop_config.json'), 'utf8')).mcpServers).toEqual({ github: { command: 'gh-mcp' } })
  })

  it('TC-DEV-026-02: an entry the owner set up by hand is kept', () => {
    const h = home()
    const dir = join(h, '.config', 'Claude')
    mkdirSync(dir, { recursive: true })
    const own = { mcpServers: { scholarcal: { command: 'npx', args: ['@scholarcal/mcp'], env: { SCHOLARCAL_API_KEY: 'sc-mine' } } } }
    writeFileSync(join(dir, 'claude_desktop_config.json'), JSON.stringify(own))
    const target = new ClaudeDesktopTarget({ fs, home: h, platform: 'linux' })
    expect(target.connect(options)).toBe('kept')
    expect(JSON.parse(readFileSync(join(dir, 'claude_desktop_config.json'), 'utf8'))).toEqual(own)
  })

  it('TC-DEV-026-03: Codex gets a marked [mcp_servers.scholarcal] table; updates replace only that table', () => {
    const h = home()
    mkdirSync(join(h, '.codex'))
    const file = join(h, '.codex', 'config.toml')
    writeFileSync(file, 'model = "gpt-5"\n\n[mcp_servers.github]\ncommand = "gh-mcp"\n')
    const target = new CodexTarget({ fs, home: h, env: {} })
    expect(target.connect(options)).toBe('added')
    let text = readFileSync(file, 'utf8')
    expect(text).toContain('[mcp_servers.github]\ncommand = "gh-mcp"')
    expect(text).toContain(`# ${MARKER}\n[mcp_servers.scholarcal]`)
    expect(text).toContain('SCHOLARCAL_MCP_PORT = "47821"')
    target.connect({ ...options, port: 47822 })
    text = readFileSync(file, 'utf8')
    expect(text.match(/\[mcp_servers\.scholarcal\]/g)).toHaveLength(1)
    expect(text).toContain('SCHOLARCAL_MCP_PORT = "47822"')
    target.disconnect()
    expect(readFileSync(file, 'utf8')).not.toContain('scholarcal')
    expect(readFileSync(file, 'utf8')).toContain('[mcp_servers.github]')
  })

  it('TC-DEV-026-04: Claude Code is connected over HTTP with its own command, at user scope', async () => {
    const calls: string[][] = []
    const target = new ClaudeCodeTarget({
      findCommand: () => '/usr/local/bin/claude',
      execFile: (_bin: string, args: string[], _o: unknown, done: (e: Error | null, out: string) => void) => {
        calls.push(args)
        done(args[1] === 'get' ? new Error('not found') : null, '')
      },
    })
    expect(await target.connect(options)).toBe('added')
    expect(calls.at(-1)).toEqual(['mcp', 'add', '--scope', 'user', '--transport', 'http', 'scholarcal', options.url])
  })

  it('TC-DEV-026-05: only installed apps are touched, and the result reads in plain words', async () => {
    const h = home()
    const connector = new AgentConnector({ fs, home: h, platform: 'darwin', env: { PATH: '' }, execFile: () => {} , targets: [
      (d: any) => new CodexTarget(d), (d: any) => new ClaudeDesktopTarget(d),
    ] })
    expect(await connector.connectAll(options)).toEqual([])
    expect(describeResults([])).toMatch(/No agent apps were found/)
    expect(describeResults([{ id: 'codex', label: 'Codex', outcome: 'added' }])).toMatch(/Codex: connected[\s\S]*Quit and reopen/)
  })
})
