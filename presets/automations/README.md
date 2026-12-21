# Automation Presets

These files are direct JSON payloads for:

- `POST /api/automations`

## Import examples

```bash
curl -X POST http://localhost:3001/api/automations \
  -H 'Content-Type: application/json' \
  --cookie "sb-access-token=..." \
  --data @presets/automations/01-daily-inbox-cleanup.json
```

```bash
curl -X POST http://localhost:3001/api/automations \
  -H 'Content-Type: application/json' \
  --cookie "sb-access-token=..." \
  --data @presets/automations/02-reply-drafting-queue-no-auto-send.json
```

```bash
curl -X POST http://localhost:3001/api/automations \
  -H 'Content-Type: application/json' \
  --cookie "sb-access-token=..." \
  --data @presets/automations/03-action-required-to-tasks-and-tentative-blocks.json
```

After import:
1. Validate (if needed)
2. Activate
3. Run (manual) or wait for schedule trigger pipeline

## One-click import (all 3 presets)

```bash
curl -X POST http://localhost:3001/api/automations/presets/import \
  -H 'Content-Type: application/json' \
  --cookie "sb-access-token=..." \
  --data '{"activate":false,"overwrite":false}'
```

Optional body fields:
- `presets`: subset list
- `activate`: create as active instead of validated
- `overwrite`: update existing presets with same names
