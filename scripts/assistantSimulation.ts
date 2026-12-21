// npx tsx scripts/assistantSimulation.ts <origin> <key-env-name> <shared-calendar-uuid>
// Only against an isolated test deployment with ASSISTANT_SIMULATION_CALENDAR set.
import { writeFileSync } from 'node:fs'
import { cleanup, failures, scenarios } from '../lib/assistant/simulation/scenarios'

async function main() {
  const [origin, name, calendar] = process.argv.slice(2)
  const key = process.env[name]
  const url = new URL(origin)
  if (!key || !calendar || (url.protocol !== 'https:' && url.hostname !== 'localhost')) throw Error()
  const endpoint = '/assistant/simulation'
  async function call(path: string, method = 'GET', body?: unknown) {
    const response = await fetch(url.origin + '/api' + path, {
      method, redirect: 'error', body: JSON.stringify(body),
      headers: { authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    })
    if (!response.ok) throw Error()
    return response.json()
  }
  const results: { id: string; stage: string; errors: string[]; runs: string[] }[] = []
  for (const scenario of scenarios) {
    const result = { id: scenario.id, stage: 'error', errors: [] as string[], runs: [] as string[] }
    const list = async (run: string): Promise<string[]> => {
      const { ids } = await call(endpoint + '?' + new URLSearchParams({ calendar, run }))
      if (!Array.isArray(ids)) throw Error()
      return ids
    }
    async function schedule(message: string) {
      const run = crypto.randomUUID()
      if ((await list(run)).length) throw Error()
      result.runs.push(run)
      const reply = await call(endpoint, 'POST', { calendar, run, message })
      const ids = await list(run)
      if (reply.stage === 'clarification' && ids.length) result.errors.push('unexpected write')
      if (reply.status === 'completed' && !ids.length) result.errors.push('untracked write')
      return { reply, ids }
    }
    try {
      if (scenario.must_name_conflict) {
        const seed = await schedule('Add Design Review tomorrow 10am to 11am')
        if (!seed.ids.length) throw Error()
      }
      const { reply } = await schedule(scenario.message)
      result.stage = String(reply.stage)
      result.errors.push(...failures(scenario, reply))
    } catch {
      result.errors.push('request failed')
    } finally {
      for (const run of result.runs) {
        try {
          const left = await cleanup(await list(run), id => call('/public/v1/events/' + encodeURIComponent(id), 'DELETE'), () => list(run))
          if (left.length) result.errors.push('cleanup failed ' + left.join(','))
        } catch { result.errors.push('cleanup unverified') }
      }
    }
    results.push(result)
    writeFileSync('assistant-simulation.json', JSON.stringify(results, null, 2))
    writeFileSync('assistant-simulation.md', ['| Scenario | Stage | Result |','|---|---|---|',
      ...results.map(r => `| ${r.id} | ${r.stage} | ${r.errors.join(', ') || 'pass'} |`)].join('\n') + '\n')
    if (result.errors.length) process.exitCode = 1
    if (result.errors.some(e => e.startsWith('cleanup') || e === 'untracked write')) break
  }
}
main().catch(() => { console.error('Simulation failed. Check arguments and sandbox configuration.'); process.exitCode = 1 })
