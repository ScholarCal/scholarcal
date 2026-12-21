const { readFile, writeFile } = require('node:fs/promises')
const { build: { appx } } = require('../package.json')

const fields = {
  identityName: 'SCHOLARCAL_STORE_IDENTITY_NAME',
  publisher: 'SCHOLARCAL_STORE_PUBLISHER',
  publisherDisplayName: 'SCHOLARCAL_STORE_PUBLISHER_DISPLAY_NAME',
  applicationId: 'SCHOLARCAL_STORE_APPLICATION_ID',
  displayName: 'SCHOLARCAL_STORE_DISPLAY_NAME',
}

// electron-builder 24 hardcodes MinVersion 10.0.14316.0 (x64) / 10.0.16299.0
// (arm64). Packaged full-trust apps need at least Windows 10 1809 for the Store,
// so pin a supported floor and the newest Windows release this was tested on.
const MIN_VERSION = '10.0.17763.0'
const MAX_VERSION_TESTED = '10.0.26100.0'

const xmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

// DSK-017: a Store install cannot use the HKCU Run entry (registry writes are
// virtualized for packaged apps), so the robot starts at login through a
// startup task. Windows lists it in Task Manager and Settings > Apps > Startup,
// where the user can turn it off; the app never turns it back on. The robot
// itself quits at once unless the desktop app has an account signed in (see
// electron/companionAtLogin.js). Never rename the task id: Windows keys the
// user's on/off choice to it.
const STARTUP_TASK_ID = 'ScholarCalCompanion'
const STARTUP_TASK_NAME = 'ScholarCal Companion'
// Same arguments as the Run entry (AT_LOGIN_ARGS). uap10:Parameters needs
// Windows 10 2004; older builds ignore the ignorable attribute and start the app window.
const STARTUP_TASK_ARGS = '--scholarcal-companion --at-login'
const UAP10 = 'http://schemas.microsoft.com/appx/manifest/uap/windows10/10'

function addStartupTask(manifest) {
  if (!manifest.includes('<Applications>') || manifest.includes('Category="windows.startupTask"')) return manifest
  const executable = /<Application [^>]*Executable="([^"]+)"/.exec(manifest)?.[1]
  if (!executable) throw new Error('AppX manifest has no Application executable')
  const task = `<desktop:Extension Category="windows.startupTask" Executable="${executable}" EntryPoint="Windows.FullTrustApplication" uap10:Parameters="${STARTUP_TASK_ARGS}">` +
    `<desktop:StartupTask TaskId="${STARTUP_TASK_ID}" Enabled="true" DisplayName="${STARTUP_TASK_NAME}" /></desktop:Extension>`
  let result = /<Extensions>/.test(manifest)
    ? manifest.replace(/<Extensions>/, `<Extensions>${task}`)
    : manifest.replace(/<\/Application>/, `<Extensions>${task}</Extensions></Application>`)
  if (!result.includes(task)) throw new Error('AppX manifest has no place for the startup task')
  result = result.replace(/<Package\b([^>]*)>/, (tag, attrs) => {
    let next = attrs
    if (!/xmlns:desktop=/.test(next)) next += ' xmlns:desktop="http://schemas.microsoft.com/appx/manifest/desktop/windows10"'
    if (!/xmlns:uap10=/.test(next)) next += ` xmlns:uap10="${UAP10}"`
    if (/IgnorableNamespaces="/.test(next)) {
      next = next.replace(/IgnorableNamespaces="([^"]*)"/, (_, list) => `IgnorableNamespaces="${[...new Set([...list.split(/\s+/).filter(Boolean), 'uap10'])].join(' ')}"`)
    } else next += ' IgnorableNamespaces="uap10"'
    return `<Package${next}>`
  })
  return result
}

// electron-builder 24 doesn't expand environment variables in AppX identity
// fields. Replace the configured markers before MakeAppx validates and packs XML.
async function configureStoreManifest(file) {
  const manifest = await readFile(file, 'utf8')
  const values = new Map(Object.entries(fields).map(([field, variable]) => {
    const value = process.env[variable]?.trim() || appx[field]
    return [appx[field], value.replace(/[&<>"']/g, char => xmlEntities[char])]
  }))
  const markers = [...values.keys()].map(marker => marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const resolved = addStartupTask(manifest)
    .replace(new RegExp(markers.join('|'), 'g'), marker => values.get(marker))
    .replace(
      /(<TargetDeviceFamily Name="Windows\.Desktop") MinVersion="[^"]*" MaxVersionTested="[^"]*"/,
      `$1 MinVersion="${MIN_VERSION}" MaxVersionTested="${MAX_VERSION_TESTED}"`,
    )
  await writeFile(file, resolved)
}

module.exports = configureStoreManifest
module.exports.MIN_VERSION = MIN_VERSION
module.exports.MAX_VERSION_TESTED = MAX_VERSION_TESTED
module.exports.STARTUP_TASK_ID = STARTUP_TASK_ID
module.exports.STARTUP_TASK_ARGS = STARTUP_TASK_ARGS
module.exports.addStartupTask = addStartupTask
