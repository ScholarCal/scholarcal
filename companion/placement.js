// Window geometry for the robot overlay and the companion panel (CMP-005, CMP-008).
// Pure functions so the controller can be tested without a display.

function clampToArea(x, y, width, height, area) {
  const maxX = area.x + Math.max(0, area.width - width)
  const maxY = area.y + Math.max(0, area.height - height)
  return { x: Math.round(Math.min(Math.max(x, area.x), maxX)), y: Math.round(Math.min(Math.max(y, area.y), maxY)) }
}

function contains(area, x, y, width, height) {
  return x >= area.x && y >= area.y && x + width <= area.x + area.width && y + height <= area.y + area.height
}

/** The bottom-right corner of the primary display's work area. */
function defaultOverlayPosition(size, workArea) {
  return { x: workArea.x + workArea.width - size.width - 16, y: workArea.y + workArea.height - size.height - 16 }
}

/**
 * A saved position is used only when the whole overlay still fits inside one
 * display's work area (a display may have been unplugged since).
 */
function restoreOverlayPosition(saved, size, displays, primaryWorkArea) {
  const x = Number(saved?.x)
  const y = Number(saved?.y)
  if (Number.isFinite(x) && Number.isFinite(y) &&
      displays.some(display => contains(display.workArea, x, y, size.width, size.height))) {
    return { x: Math.round(x), y: Math.round(y) }
  }
  return defaultOverlayPosition(size, primaryWorkArea)
}

/**
 * Moves the overlay by a drag delta from where the drag started, kept inside the
 * work area of the display the result lands on.
 */
function dragOverlayPosition(origin, delta, size, displayAt) {
  const dx = Number(delta?.dx)
  const dy = Number(delta?.dy)
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null
  const x = origin.x + Math.max(-20_000, Math.min(20_000, dx))
  const y = origin.y + Math.max(-20_000, Math.min(20_000, dy))
  return clampToArea(x, y, size.width, size.height, displayAt({ x, y, width: size.width, height: size.height }).workArea)
}

/**
 * Places the companion panel under a menu-bar icon (macOS) or above a taskbar
 * icon (Windows). An icon hidden behind the notch or overflowing the menu bar
 * can report empty or off-screen bounds, so the panel then falls back to the
 * top-right corner of the work area.
 */
function panelPosition(trayBounds, size, workArea) {
  const usable = trayBounds && trayBounds.width > 0 && trayBounds.height > 0 &&
    trayBounds.x >= workArea.x - 1 && trayBounds.x <= workArea.x + workArea.width
  if (!usable) return clampToArea(workArea.x + workArea.width - size.width - 8, workArea.y + 6, size.width, size.height, workArea)
  const x = trayBounds.x + trayBounds.width / 2 - size.width / 2
  const below = trayBounds.y < workArea.y + workArea.height / 2
  const y = below ? trayBounds.y + trayBounds.height + 6 : trayBounds.y - size.height - 6
  return clampToArea(x, y, size.width, size.height, workArea)
}

/** Width of the robot drawing at the overlay's bottom-right corner (robot.css). */
const ROBOT_WIDTH = 150
/** How far the flashcard reaches left from the overlay's right edge: 250 px wide, 12 px in (robot.css). */
const CARD_REACH = 262

/**
 * CMP-008: the panel sits beside the robot, bottom-aligned with it, on the
 * side the pointing arm can reach: left of the robot, or right of it when the
 * robot is near the left edge of the screen. While a flashcard is up
 * (`cardShowing`) a panel on the left stops before the card instead, so
 * neither covers the other.
 */
function panelBesideRobot(overlay, size, workArea, cardShowing = false) {
  const robotRight = overlay.x + overlay.width
  const y = overlay.y + overlay.height - size.height - 8
  const leftX = robotRight - (cardShowing ? CARD_REACH : ROBOT_WIDTH) - size.width - 4
  if (leftX >= workArea.x) return { ...clampToArea(leftX, y, size.width, size.height, workArea), side: 'left' }
  return { ...clampToArea(robotRight - 4, y, size.width, size.height, workArea), side: 'right' }
}

module.exports = { panelBesideRobot, clampToArea, defaultOverlayPosition, restoreOverlayPosition, dragOverlayPosition, panelPosition }
