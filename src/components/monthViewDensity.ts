// Adaptive density tokens for MonthView.
// Each density mode defines pixel values for cell layout. maxVisible is computed
// from these tokens using: floor((cellHeight - dateHeader - padding) / (chip + gap))
// This replaces hardcoded caps (2/3/4/5) with space-derived values.

export type DenseLevel = 'roomy' | 'normal' | 'dense' | 'dense-max'
export type MonthLayoutMode = 'comfortable' | 'dense'
export type MonthTokenFamily = 'standard' | 'compact'

/** Desktop keeps the compact calendar users already know; mobile opens roomy. */
export const DEFAULT_MONTH_LAYOUT_MODE: MonthLayoutMode = 'dense'

export function defaultMonthLayoutModeForViewport(isMobile: boolean): MonthLayoutMode {
  return isMobile ? 'comfortable' : DEFAULT_MONTH_LAYOUT_MODE
}

/** Keep every month-view surface on the same zoom-to-density thresholds. */
export function zoomToDensityLevel(zoom: number): DenseLevel {
  if (zoom >= 1.2) return 'roomy'
  if (zoom >= 0.95) return 'normal'
  if (zoom >= 0.8) return 'dense'
  return 'dense-max'
}

export type MonthPresentation = {
  tokenFamily: MonthTokenFamily
  isCompact: boolean
  density: DenseLevel
  gridMinWidth: string | undefined
  wrapEventTitles: boolean
}

/**
 * Resolve the base layout and semantic zoom independently.
 *
 * Comfortable always uses the standard token family while Dense always uses
 * compact tokens. Pinching changes only the density level within that family.
 */
export function getMonthPresentation(
  layoutMode: MonthLayoutMode,
  zoom: number,
  expandWidthOnZoom = false,
): MonthPresentation {
  const density = zoomToDensityLevel(zoom)
  return {
    tokenFamily: layoutMode === 'dense' ? 'compact' : 'standard',
    isCompact: layoutMode === 'dense',
    density,
    gridMinWidth: layoutMode === 'comfortable' && expandWidthOnZoom
      ? `${Math.max(100, zoom * 100)}%`
      : undefined,
    wrapEventTitles: density === 'roomy',
  }
}

export type DensityTokens = {
  cellHeight: number    // min-height of each day cell in px
  chipHeight: number    // height of one event chip in px
  chipGap: number       // vertical gap between chips in px
  dateHeaderHeight: number // height of the date number row in px
  cellPadding: number   // total vertical padding (top + bottom + mt-1 gap)
}

// Standard mode: generous cell heights, chips shrink at higher zoom → more visible
// Dense-max cells are taller + chips smaller = naturally fits more events
export const DENSITY_TOKENS: Record<MonthTokenFamily, Record<DenseLevel, DensityTokens>> = {
  standard: {
    // 'roomy' = zoomed in: tall chips that wrap the title to 2 lines so you
    // read "Section 3.3 Homework" instead of "S…".
    'roomy':     { cellHeight: 144, chipHeight: 40, chipGap: 3, dateHeaderHeight: 24, cellPadding: 10 },
    'normal':    { cellHeight: 104, chipHeight: 18, chipGap: 2, dateHeaderHeight: 22, cellPadding: 10 },
    'dense':     { cellHeight: 108, chipHeight: 16, chipGap: 2, dateHeaderHeight: 20, cellPadding: 8 },
    'dense-max': { cellHeight: 112, chipHeight: 14, chipGap: 1, dateHeaderHeight: 18, cellPadding: 8 },
  },
  compact: {
    'roomy':     { cellHeight: 124, chipHeight: 36, chipGap: 3, dateHeaderHeight: 22, cellPadding: 8 },
    'normal':    { cellHeight: 80, chipHeight: 16, chipGap: 2, dateHeaderHeight: 20, cellPadding: 8 },
    'dense':     { cellHeight: 84, chipHeight: 14, chipGap: 2, dateHeaderHeight: 18, cellPadding: 6 },
    'dense-max': { cellHeight: 88, chipHeight: 12, chipGap: 1, dateHeaderHeight: 16, cellPadding: 6 },
  },
}

/** Zoom at which chips reach their smallest type. Matches MAX_MONTH_ZOOM. */
const CHIP_FONT_SHRINK_END_ZOOM = 2
/** Zooming in starts shrinking the type from the default zoom upward. */
const CHIP_FONT_SHRINK_START_ZOOM = 1
/** Tailwind leading-tight, which the chip uses. */
const CHIP_LINE_HEIGHT = 1.25
/** Roomy chips carry 3px of padding top and bottom. */
const ROOMY_CHIP_PADDING_Y = 6

/**
 * Event-chip font size in px.
 *
 * Zooming in used to grow the type along with the cell, so a taller chip still
 * showed the same few characters and titles read as truncated. Now the extra
 * height is spent on characters instead: from the default zoom upward the
 * size eases down toward a floor, so more of each title fits per line and,
 * with `eventChipLines`, the whole title becomes readable. Zooming out keeps
 * the established small sizes. It never grows as zoom increases.
 */
export function eventChipFontSize(density: DenseLevel, isCompact: boolean, zoom: number): number {
  if (density === 'dense-max') return 10
  if (density === 'dense') return isCompact ? 10 : 11
  const start = isCompact ? 10 : 12
  const floor = isCompact ? 8 : 9
  const span = CHIP_FONT_SHRINK_END_ZOOM - CHIP_FONT_SHRINK_START_ZOOM
  const progress = Math.min(1, Math.max(0, (zoom - CHIP_FONT_SHRINK_START_ZOOM) / span))
  // Half-pixel steps: fine enough to feel continuous, coarse enough that a
  // single wheel tick does not re-layout every chip on the page.
  return Math.round((start - (start - floor) * progress) * 2) / 2
}

/** How many title lines a chip shows. Only roomy wraps; it gains lines as zoom grows. */
export function eventChipLines(density: DenseLevel, zoom: number): number {
  if (density !== 'roomy') return 1
  if (zoom >= 1.8) return 4
  if (zoom >= 1.5) return 3
  return 2
}

export type ChipTypography = {
  fontSize: number
  lines: number
  chipHeight: number
}

/**
 * Everything a chip needs to size itself at one zoom level. The height is
 * whatever the wrapped lines need (never below the density token), so a
 * four-line title at maximum zoom is fully visible rather than clipped.
 */
export function eventChipTypography(
  tokens: DensityTokens,
  density: DenseLevel,
  isCompact: boolean,
  zoom: number,
): ChipTypography {
  const fontSize = eventChipFontSize(density, isCompact, zoom)
  const lines = eventChipLines(density, zoom)
  const chipHeight = lines === 1
    ? tokens.chipHeight
    : Math.max(tokens.chipHeight, Math.ceil(lines * fontSize * CHIP_LINE_HEIGHT) + ROOMY_CHIP_PADDING_Y)
  return { fontSize, lines, chipHeight }
}

/** Compute how many event chips fit in a cell from layout tokens. */
export function computeMaxVisibleEvents(tokens: DensityTokens): number {
  const available = tokens.cellHeight - tokens.dateHeaderHeight - tokens.cellPadding
  const rowHeight = tokens.chipHeight + tokens.chipGap
  return Math.max(1, Math.min(12, Math.floor(available / rowHeight)))
}
