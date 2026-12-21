const path = require('node:path')

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/
const MAX_MODELS = 24
const isModel = value => typeof value === 'string' && MODEL_ID.test(value)

function readText(fs, file) {
  try { return fs.readFileSync(file, 'utf8') } catch { return '' }
}

function readJson(fs, file) {
  try { return JSON.parse(readText(fs, file)) } catch { return null }
}

function codexModels({ fs, env, home }) {
  const dir = env.CODEX_HOME || path.join(home, '.codex')
  const config = readText(fs, path.join(dir, 'config.toml'))
  // Only the top-level model applies when the runner opens Codex without a profile.
  const topLevel = config.split(/^\s*\[/m, 1)[0]
  const model = topLevel.match(/^\s*(?:model|"model"|'model')\s*=\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)')[ \t]*(?:#.*)?$/m)
  const defaultModel = model?.[1] ?? model?.[2]
  const entries = readJson(fs, path.join(dir, 'models_cache.json'))?.models
  const listed = Array.isArray(entries)
    ? [...new Set(entries.filter(entry => entry?.visibility === 'list' && isModel(entry.slug)).map(entry => entry.slug))]
    : []
  const models = listed.slice(0, MAX_MODELS)
  return {
    runtime: 'codex', models,
    ...(isModel(defaultModel) ? { default_model: defaultModel } : {}),
    ...(isModel(defaultModel) && Array.isArray(entries) ? { default_available: listed.includes(defaultModel) } : {}),
  }
}

function claudeModels({ fs, env, home }) {
  const settings = readJson(fs, path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json'))
  const defaultModel = env.ANTHROPIC_MODEL || settings?.env?.ANTHROPIC_MODEL || settings?.model
  const aliases = ['SONNET', 'OPUS', 'HAIKU']
  const configured = aliases.map(alias => env[`ANTHROPIC_DEFAULT_${alias}_MODEL`] || settings?.env?.[`ANTHROPIC_DEFAULT_${alias}_MODEL`])
  const models = [...new Set([defaultModel, ...configured, ...aliases.map(alias => alias.toLowerCase())].filter(isModel))]
  return { runtime: 'claude-code', models, ...(isModel(defaultModel) ? { default_model: defaultModel } : {}) }
}

const CLI_MODEL_REPORTS = { codex: codexModels, 'claude-code': claudeModels }
function discoverCliModels(runtime, options) {
  return Object.hasOwn(CLI_MODEL_REPORTS, runtime) ? CLI_MODEL_REPORTS[runtime](options) : null
}

module.exports = { MODEL_ID, discoverCliModels }
