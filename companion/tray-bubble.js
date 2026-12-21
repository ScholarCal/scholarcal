// CMP-015: reminders while the robot is hidden appear as a tiny bubble under
// the menu-bar robot icon (like macOS's low-battery notice), and duplicate
// reminders (the same event imported from two feeds) show once. Pure functions.

const TRAY_BUBBLE = { width: 300, height: 34 }
const TRAY_BUBBLE_MS = 8_000
const DEDUPE_MS = 60_000

/**
 * Where the bubble goes: centred under the tray icon, kept inside the work area
 * of the display holding the icon. Null when the icon's bounds are unknown or
 * off every display (e.g. hidden behind the notch on a crowded menu bar), so the
 * caller can fall back to a Notification Center alert.
 */
function trayBubblePosition(bounds, size, displays) {
  const x = Number(bounds?.x), y = Number(bounds?.y), width = Number(bounds?.width), height = Number(bounds?.height)
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null
  const cx = x + width / 2
  const cy = y + height / 2
  const display = (displays ?? []).map(d => ({ ...d, bounds: d.bounds ?? d.workArea })).find(({ bounds: area }) => area &&
    cx >= area.x && cx < area.x + area.width && cy >= area.y && cy < area.y + area.height)
  if (!display) return null
  const area = display.workArea ?? display.bounds
  const left = Math.min(Math.max(cx - size.width / 2, area.x + 4), area.x + area.width - size.width - 4)
  const top = Math.max(y + height + 4, area.y + 2)
  return { x: Math.round(left), y: Math.round(Math.min(top, area.y + area.height - size.height)) }
}

const LEADING_EMOJI = /^\s*(\p{Extended_Pictographic}\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*)\s*/u

/** One line: theme emoji, title and "in 15 min" (or "now"); otherwise the reminder text. */
function trayBubbleText(text, card, now) {
  const message = String(text ?? '').replace(/\s+/g, ' ').trim()
  const title = typeof card?.title === 'string' ? card.title.replace(/\s+/g, ' ').trim() : ''
  const starts = Number(card?.starts)
  if (card?.kind === 'prep' || card?.kind === 'deck' || !title || !Number.isFinite(starts)) return clip(message, 90)
  const emoji = LEADING_EMOJI.test(title) ? '' : (message.match(LEADING_EMOJI)?.[1] ?? '🗓️')
  const minutes = Math.ceil((starts - now) / 60_000)
  const verb = card.kind === 'task' ? 'due' : ''
  const when = minutes <= 0 ? (verb ? 'due now' : 'now') : `${verb ? 'due ' : ''}in ${formatMinutes(minutes)}`
  return clip(`${emoji ? emoji + ' ' : ''}${title}`, 70 - when.length) + ' · ' + when
}

function formatMinutes(minutes) {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`
}

function clip(text, max) {
  const chars = [...text]
  return chars.length <= max ? text : chars.slice(0, Math.max(1, max - 1)).join('') + '…'
}

/** Same title (ignoring case, spacing and a leading emoji) and start minute = same reminder. */
function reminderKey(text, card) {
  const title = typeof card?.title === 'string' ? card.title : ''
  const starts = Number(card?.starts)
  if (card?.kind === 'deck') return 'deck|' + card.id + '|' + starts
  if (title && Number.isFinite(starts)) {
    return (card.kind === 'prep' ? 'prep|' : '') + normalize(title) + '|' + Math.floor(starts / 60_000)
  }
  return 'text|' + normalize(String(text ?? ''))
}

function normalize(text) {
  return text.replace(LEADING_EMOJI, '').replace(/\s+/g, ' ').trim().toLowerCase()
}

/**
 * Returns a gate that answers true the first time a reminder is seen and false
 * for the same reminder again within the window (e.g. two imported class feeds).
 */
function reminderDeduper(windowMs = DEDUPE_MS) {
  const seen = new Map()
  return (text, card, now) => {
    for (const [key, at] of seen) if (now - at >= windowMs) seen.delete(key)
    const key = reminderKey(text, card)
    if (seen.has(key)) return false
    seen.set(key, now)
    return true
  }
}

module.exports = { DEDUPE_MS, TRAY_BUBBLE, TRAY_BUBBLE_MS, reminderDeduper, reminderKey, trayBubblePosition, trayBubbleText }
