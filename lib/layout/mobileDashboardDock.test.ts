import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dashboardSource = readFileSync(
  join(process.cwd(), 'app/(app)/dashboard/page.tsx'),
  'utf8',
)

describe('mobile dashboard dock layout contract', () => {
  it('uses the same mobile breakpoint as the application shell', () => {
    expect(dashboardSource).toContain("window.matchMedia(MOBILE_NAV_MEDIA_QUERY)")
    expect(dashboardSource).not.toContain("window.matchMedia('(max-width: 767px)')")
  })

  it('does not reveal desktop dashboard controls inside the mobile shell range', () => {
    // The greeting, period, and view controls moved into the top app bar. They
    // render only through the navbar portal, and the navbar itself is hidden
    // below lg, so they cannot leak into the mobile shell.
    const navbarSource = readFileSync(join(process.cwd(), 'src/components/navigation/Navbar.tsx'), 'utf8')
    expect(navbarSource).toMatch(/<nav className="hidden[^"]*lg:block/)
    expect(dashboardSource).toContain('<NavbarPortal>')
    expect(dashboardSource.indexOf('<DashboardToolbar')).toBeGreaterThan(dashboardSource.indexOf('<NavbarPortal>'))
    expect(dashboardSource).toMatch(/\{!isMobileViewport && \(\s*<NavbarPortal>/)

    for (const marker of [
      'data-desktop-today-events',
    ]) {
      const markerIndex = dashboardSource.indexOf(marker)
      const elementStart = dashboardSource.lastIndexOf('<', markerIndex)
      const elementEnd = dashboardSource.indexOf('>', markerIndex)
      const openingTag = dashboardSource.slice(elementStart, elementEnd)

      expect(markerIndex, marker).toBeGreaterThan(-1)
      expect(openingTag, marker).toContain('hidden')
      expect(openingTag, marker).toContain('lg:flex')
      expect(openingTag, marker).not.toContain('md:flex')
    }
  })

  it('keeps the fixed dock outside the overflow-scrolling mobile calendar surface', () => {
    const mobileSurfaceStart = dashboardSource.indexOf('ref={mobileCalendarSurfaceRef}')
    const desktopBranchStart = dashboardSource.indexOf(') : (', mobileSurfaceStart)
    const dockStart = dashboardSource.indexOf('data-mobile-dashboard-dock')

    expect(mobileSurfaceStart).toBeGreaterThan(-1)
    expect(desktopBranchStart).toBeGreaterThan(mobileSurfaceStart)
    expect(dockStart).toBeGreaterThan(desktopBranchStart)
    expect(dashboardSource.slice(mobileSurfaceStart, desktopBranchStart)).not.toContain(
      'data-mobile-dashboard-dock',
    )
  })

  it('keeps the dock fixed, mobile-only, and safe-area aware', () => {
    const dockStart = dashboardSource.indexOf('data-mobile-dashboard-dock')
    const dockElementStart = dashboardSource.lastIndexOf('<div', dockStart)
    const dockMarkup = dashboardSource.slice(dockElementStart, dockStart + 550)

    expect(dockElementStart).toBeGreaterThan(-1)
    expect(dockMarkup).toContain('role="toolbar"')
    expect(dockMarkup).toContain('fixed')
    expect(dockMarkup).toContain('lg:hidden')
    expect(dockMarkup).toContain('env(safe-area-inset-bottom')
  })
})
