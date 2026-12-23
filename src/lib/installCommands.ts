/**
 * Install commands shown on the website. `npmPackage` names the published
 * package a command needs, so a test can keep unpublished names off the site
 * (TRM-010).
 */
export interface InstallCommand {
  id: string
  title: string
  description: string
  command: string
  npmPackage?: string
  href: string
  linkLabel: string
}

export const INSTALL_COMMANDS: readonly InstallCommand[] = [
  {
    id: 'mcp',
    title: 'ScholarCal for your agent',
    description:
      'Runs ScholarCal’s tools next to your agent. Each tool calls the ScholarCal API with your key, so set SCHOLARCAL_API_KEY first. Needs Node.js 20 or later.',
    command: 'npx -y @scholarcal/mcp',
    npmPackage: '@scholarcal/mcp',
    href: 'https://www.npmjs.com/package/@scholarcal/mcp',
    linkLabel: 'ScholarCal on npm',
  },
  {
    id: 'coordination',
    title: 'Scholar Coordination',
    description:
      'Runs Claude Code, Codex and Gemini agents on one project, across Git worktrees and computers. Needs Node.js 22.18 or later.',
    command: 'npx scholar-coordination --help',
    npmPackage: 'scholar-coordination',
    href: 'https://www.npmjs.com/package/scholar-coordination',
    linkLabel: 'Scholar Coordination on npm',
  },
  {
    id: 'api',
    title: 'ScholarCal API',
    description:
      'Nothing to install. Create a key in Settings → API Keys, then call it from any language. This one shows your plan and what’s left this week.',
    command: 'curl -H "Authorization: Bearer $SCHOLARCAL_API_KEY" https://scholarcal.com/api/public/v1/usage',
    href: '/docs/api',
    linkLabel: 'API reference',
  },
]
