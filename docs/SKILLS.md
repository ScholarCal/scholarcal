# ScholarCal Agent Handoff

Give an AI agent this instruction:

> Read https://scholarcal.com/skill.md and follow it to plan and schedule with
> my private ScholarCal account. Use my revocable ScholarCal API key only in
> the Authorization header, inspect planning context when I do not provide a
> time, and do not claim completion without receipts.

The canonical source lives at [`skills/scholarcal/SKILL.md`](../skills/scholarcal/SKILL.md).
The same contract is published through:

- Skill: `https://scholarcal.com/skill.md`
- OpenAPI: `https://scholarcal.com/openapi.yaml`
- Remote MCP: `https://scholarcal.com/api/mcp`

API keys are created and revoked in ScholarCal Settings → API Keys. Read-only
agents need `agent:read`; scheduling and undo need `agent:write`. The Moltbook
flow was an inspiration for this handoff format, but it is not part of the
ScholarCal integration and no social-account verification is required.
