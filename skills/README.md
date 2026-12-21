# ScholarCal Agent Skills

Markdown skills that teach an AI agent (Claude Code, Claude Agent SDK, or any
skill-aware agent) how to use ScholarCal. Each skill is a folder with a
`SKILL.md` (YAML frontmatter + instructions) — the Anthropic agent-skill format.

| Skill | Teaches |
|---|---|
| [scholarcal](./scholarcal/SKILL.md) | Canonical personal planning skill: inspect context, select available times, schedule compound/multi-day requests, and undo workflows |
| [scholarcal-calendar](./scholarcal-calendar/SKILL.md) | Create events and check availability via the public API / MCP tools |
| [scholarcal-messaging](./scholarcal-messaging/SKILL.md) | Draft email and schedule one-shot future sends ("email Joseph at 5pm") |
| [scholarcal-a2a](./scholarcal-a2a/SKILL.md) | Agent-to-agent meeting negotiation and finalization |

## Install into Claude Code

```bash
# personal (all projects)
cp -R skills/scholarcal ~/.claude/skills/

# or project-scoped
cp -R skills/scholarcal-* .claude/skills/
```

Then either give the agent a ScholarCal API key as env (`SCHOLARCAL_API_KEY`)
for direct HTTP, or configure the MCP server so the tools are typed:

```json
{
  "mcpServers": {
    "scholarcal": {
      "command": "node",
      "args": ["<repo>/mcp-server/dist/index.js"],
      "env": {
        "SCHOLARCAL_API_BASE_URL": "https://scholarcal.com",
        "SCHOLARCAL_API_KEY": "sc-..."
      }
    }
  }
}
```

API keys are created in ScholarCal → Settings → API Keys with scopes
`agent:read` / `agent:write`. Treat a key like a password: it acts as you.

Agents that support remote MCP can connect directly to
`https://scholarcal.com/api/mcp` with the same bearer key. An installable copy
of the canonical skill is also published at `https://scholarcal.com/skill.md`.

## Obsidian

This folder (and `docs/`) is plain Markdown — open the repository root as an
Obsidian vault, or symlink `skills/` into an existing vault, to browse and edit
skills with backlinks and search. Frontmatter renders as Obsidian properties.
Keep the `SKILL.md` filename and frontmatter keys (`name`, `description`)
intact so agent runtimes can still load the skills.
