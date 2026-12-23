import { describe, expect, it } from 'vitest'
import { GET as getSkill } from './skill.md/route'
import { GET as getSkillsAlias } from './skills.md/route'
import { GET as getOpenApi } from './openapi.yaml/route'

describe('public ScholarCal agent documents', () => {
  it('publishes the canonical installable skill at singular and plural URLs', async () => {
    const singular = await getSkill()
    const plural = await getSkillsAlias()
    const singularText = await singular.text()
    expect(singular.headers.get('content-type')).toContain('text/markdown')
    expect(singularText).toContain('name: scholarcal')
    expect(singularText).toContain('get_planning_context')
    for (const term of ['scholarcal.env', 'scholarcal-credentials.json', 'SCHOLARCAL_CREDENTIALS_FILE', 'chmod 600']) {
      expect(singularText).toContain(term)
    }
    expect(await plural.text()).toBe(singularText)
  })

  it('publishes the agent planning and MCP OpenAPI contract', async () => {
    const response = await getOpenApi()
    const document = await response.text()
    expect(response.headers.get('content-type')).toContain('application/yaml')
    expect(document).toContain('/api/public/v1/context:')
    expect(document).toContain('/api/public/v1/assistant/schedule:')
    expect(document).toContain('/api/mcp:')
    expect(document).toContain('/api/public/v1/calendars:')
    expect(document).toContain('/api/public/v1/events/{eventId}:')
    expect(document).toContain('recurrence_rule')
    expect(document).toContain('/api/public/v1/search:')
    expect(document).toContain('/api/public/v1/related:')
  })

  it('teaches calendar targeting and event management in the skill', async () => {
    const text = await (await getSkill()).text()
    for (const tool of ['list_calendars', 'create_calendar', 'list_events', 'update_event', 'delete_event', 'recurrence_rule']) {
      expect(text).toContain(tool)
    }
  })

  it('TC-SKL-003-01: connecting and the calendar come first; ESP32 and device jobs sit in a later Labs section', async () => {
    const text = (await (await getSkill()).text()).replace(/\r\n/g, '\n')
    const at = (heading: string) => {
      const index = text.indexOf(`\n${heading}\n`)
      expect(index, heading).toBeGreaterThan(-1)
      return index
    }
    const connect = at('## Connect')
    const plan = at('## Plan before choosing a time')
    const schedule = at('## Schedule natural-language requests')
    const calendar = at('## Choose the calendar')
    const events = at('## Use direct event tools for exact writes')
    const labs = at('## Labs')
    const esp32 = at('### ESP32 lights and speakers')
    const deviceJobs = at("### Device jobs: agents on the owner's other machines")
    expect(connect).toBeLessThan(plan)
    expect(plan).toBeLessThan(schedule)
    expect(schedule).toBeLessThan(calendar)
    expect(calendar).toBeLessThan(events)
    expect(events).toBeLessThan(labs)
    expect(labs).toBeLessThan(esp32)
    expect(labs).toBeLessThan(deviceJobs)
    // Nothing removed: the Labs tools are still taught.
    for (const tool of ['list_hardware_devices', 'send_hardware_command', 'attach_hardware_action_to_event', 'list_devices', 'send_device_message', 'get_device_message', 'request_approval', 'get_approval']) {
      expect(text).toContain(tool)
    }
  })

  it('TC-SKL-003-02: tells agents to connect through hosted MCP or REST, never to install an unpublished package', async () => {
    const text = (await (await getSkill()).text()).replace(/\r\n/g, '\n').replace(/\s+/g, ' ')
    expect(text).toContain('use the hosted MCP endpoint (`/api/mcp`) with a scoped API key, or call the REST API with the same key')
    expect(text).toContain('npx -y @scholarcal/mcp')
    expect(text).toContain('No other ScholarCal package is published yet')
    expect(text).not.toContain('can run the bundled `@scholarcal/mcp` server')
    expect(text).not.toMatch(/npm (?:i|install) (?:-g )?@scholarcal\//)
  })
})
