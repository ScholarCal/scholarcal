#!/usr/bin/env node
// Repo entry point for the ScholarCal desktop CLI (DSK-005). The implementation
// lives in packages/scholarcal-desktop-cli so it can also be published to npm
// as `scholarcal-desktop` (npx scholarcal-desktop@latest update).
//   node scripts/scholarcal-desktop.mjs status|update|dev-install <repo>|restart
//   npm run desktop -- update
import { main } from '../packages/scholarcal-desktop-cli/lib/cli.mjs'

process.exitCode = await main(process.argv.slice(2))
