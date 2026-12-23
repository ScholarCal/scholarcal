/**
 * MKT-005: the closed "Ask me" launcher floats in the bottom-right corner, which
 * is also where the footer's X and Instagram links sit. Once the footer scrolls
 * into view, lift the launcher by the part of the footer that is on screen so it
 * rides above the footer instead of covering its links.
 *
 * @param footerTop  footer's getBoundingClientRect().top, in viewport pixels
 * @param viewportHeight  window.innerHeight
 * @returns pixels to move the launcher up (0 while the footer is off screen)
 */
export function footerLift(footerTop: number, viewportHeight: number): number {
  if (!Number.isFinite(footerTop) || !Number.isFinite(viewportHeight)) return 0
  return Math.max(0, Math.ceil(viewportHeight - footerTop))
}
