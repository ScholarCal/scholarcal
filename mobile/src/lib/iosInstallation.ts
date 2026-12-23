// Shared by APNs and ActivityKit, whose opaque tokens rotate independently.
export function iosInstallation() {
  try {
    const key = 'scholarcal.iosInstallation'
    const installation_id = localStorage.getItem(key) || crypto.randomUUID()
    localStorage.setItem(key, installation_id)
    return { installation_id }
  } catch {
    return {} // Storage unavailable: keep ordinary push registration working.
  }
}
