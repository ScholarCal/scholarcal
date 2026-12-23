import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** ORG-010: the organization tools are documented for agents. */
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('ORG-010 organization docs', () => {
  it('TC-ORG-010-06: /skill.md teaches the organization tools and required email', () => {
    const skill = read('skills/scholarcal/SKILL.md')
    expect(skill).toContain('## Organizations')
    for (const tool of ['list_organizations', 'create_organization', 'invite_organization_member', 'organization_id']) {
      expect(skill).toContain(tool)
    }
    expect(skill.replace(/\r\n/g, '\n')).toContain('Required email always goes out')
  })

  it('TC-ORG-010-07: public OpenAPI documents the routes; the internal file documents the session routes', () => {
    const publicSpec = read('docs/api/scholarcal-openapi.yaml')
    expect(publicSpec).toContain('/api/public/v1/organizations:')
    expect(publicSpec).toContain('/api/public/v1/organizations/{id}/members:')
    const internal = read('docs/api/scholarcal-internal-openapi.yaml')
    for (const path of ['/api/organizations:', '/api/organizations/{id}:', '/api/organizations/{id}/members/{userId}:', '/api/organizations/{id}/accept:', '/api/organizations/{id}/calendars:']) {
      expect(internal).toContain(path)
    }
  })
})
