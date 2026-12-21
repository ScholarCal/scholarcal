'use client'

import { useAccountBackground } from './AccountBackground'

export { webAppearanceRequest, type AppearanceRequest } from './AccountBackground'

const presets = [['default', 'Midnight'], ['aurora', 'Aurora'], ['forest', 'Forest'], ['lake', 'Mountain lake']] as const

/**
 * Background controls, shown in Settings. State and syncing come from the
 * `AccountBackgroundProvider` around the app shell, so opening Settings does
 * not start a second poll and a change here repaints the app immediately.
 */
export function BackgroundPicker() {
  const account = useAccountBackground()
  if (!account?.signedIn) return null
  const { background, showInApps, status, busy, save, upload, setShowInApps } = account

  return (
    <div className="scholarcal-appearance-settings space-y-3">
      <div className="scholarcal-background-options">
        {presets.map(([id, name]) => (
          <button
            key={id}
            type="button"
            disabled={busy}
            aria-pressed={background.type === 'preset' && background.preset === id}
            onClick={() => void save({ type: 'preset', preset: id })}
          >
            {name}
          </button>
        ))}
      </div>
      <label className="block text-sm">
        Upload image{' '}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; void upload(file) }}
        />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={showInApps}
          disabled={busy}
          onChange={(event) => void setShowInApps(event.target.checked)}
        />
        <span>
          Use this background in the ScholarCal website, desktop and mobile apps
          <span className="block text-xs opacity-75">Your Chrome extension always uses it.</span>
        </span>
      </label>
      <p role="status" className="text-xs opacity-80">{status}</p>
    </div>
  )
}
