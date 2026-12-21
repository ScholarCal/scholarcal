// CMP-012: the companion never shows the web sign-in page. When its session
// is gone, the host is sent somewhere other than /companion (the sign-in
// redirect); the panel then shows a compact Reconnect state instead.

/** True when a host navigation means the companion is signed out. */
function isSignedOutNavigation(url, origin) {
  let target
  try { target = new URL(url) } catch { return false }
  if (target.origin !== origin) return false
  return !/^\/companion(\/|$|\?)/.test(target.pathname + (target.search ? '?' : ''))
}

/**
 * The installed desktop app to open from the Reconnect button: opening (or
 * focusing) it re-runs the desktop handoff. Packaged installs only; null when
 * none is found, and the button then opens ScholarCal in the browser.
 */
function desktopAppPath(platform, exists, env = {}) {
  const candidates = platform === 'darwin'
    ? ['/Applications/ScholarCal.app', env.HOME && env.HOME + '/Applications/ScholarCal.app']
    : platform === 'win32'
      // electron-builder NSIS: per-user installs go to %LOCALAPPDATA%\Programs.
      ? [env.LOCALAPPDATA && env.LOCALAPPDATA + '\\Programs\\ScholarCal\\ScholarCal.exe',
        env.ProgramFiles && env.ProgramFiles + '\\ScholarCal\\ScholarCal.exe']
      : []
  return candidates.filter(Boolean).find(exists) ?? null
}

module.exports = { isSignedOutNavigation, desktopAppPath }
