// Both launch modes use the installed runtime. Each process has its own
// application lifecycle and storage directory.
if (process.argv.includes('--scholarcal-companion')) {
  require(require('node:path').join(process.resourcesPath, 'companion', 'main.js'))
} else {
  require('./main')
}
