const path = require('node:path')

/**
 * DSK-017: in a Microsoft Store install the robot starts at login through the
 * package's startup task, which Windows runs whether or not anyone is signed
 * in. The desktop app keeps this marker in the robot's profile while an
 * account is signed in (electron/companionAtLogin.js, STORE_LOGIN_FILE), so a
 * login launch without it quits before showing anything. Direct-download and
 * Mac installs are unaffected: their login entry is removed on sign-out instead.
 */
const STORE_LOGIN_FILE = 'start-at-login'

function skipStoreLoginLaunch({ argv, windowsStore, profile, existsSync }) {
  return Boolean(windowsStore) && argv.includes('--at-login') && !existsSync(path.join(profile, STORE_LOGIN_FILE))
}

module.exports = { STORE_LOGIN_FILE, skipStoreLoginLaunch }
