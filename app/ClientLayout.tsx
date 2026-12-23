'use client';
import { ContractInbox } from '@/components/contracts/ContractInbox';
import { ContractNavProvider } from '@/components/contracts/ContractsNav';
import '@/components/contracts/detail.css';

import { CreditsProvider } from '@/components/credits/Credits'
import { AccountBackgroundProvider } from '@/components/appearance/AccountBackground'
import { useAuth } from '@/providers/AuthProvider'
import { Sidebar } from '@/components/Sidebar'
import { Suspense, createContext, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Navbar from '@/components/navigation/Navbar';
import { Button } from '@/components/ui/button';
import { Menu, X } from 'lucide-react';
import { FloatingChatWidget } from '@/components/chat/FloatingChatWidget';
import { ApprovalPrompt } from '@/components/approvals/ApprovalPrompt';
import { RecordingProvider } from '@/components/meetings/RecordingProvider';
import { RecordingIndicator } from '@/components/meetings/RecordingIndicator';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { KeyboardShortcutsHelp } from '@/components/KeyboardShortcutsHelp';
import { ShortcutHintBar } from '@/components/ShortcutHintBar';
import {
  navigationViewportForWidth,
  type NavigationViewport,
} from '@/lib/layout/navigationViewport';
import { announceNavigationOpen } from '@/lib/layout/navigationEvents';
import { WalkthroughHost } from '@/components/onboarding/WalkthroughHost';
import { NavbarSlotProvider } from '@/components/navigation/NavbarSlot';

interface CalendarContextType {
  openNewEventDialog: () => void;
}

export const CalendarContext = createContext<CalendarContextType>({
  openNewEventDialog: () => {},
});

export default function ClientLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user } = useAuth()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [navigationViewport, setNavigationViewport] = useState<NavigationViewport>('unknown')
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false)
  const router = useRouter()
  const tzSyncedRef = useRef(false)

  const handleGoTo = useCallback((path: string) => router.push(path), [router])

  useKeyboardShortcuts({
    onGoTo: handleGoTo,
    onShowHelp: () => setShortcutsHelpOpen(true),
    // Registered here rather than on the dashboard because the sidebar belongs
    // to the layout — `[` should work on Notes and Settings too, not only on the
    // calendar. Uses the functional setter so it does not depend on
    // handleSidebarToggle, which is defined further down.
    onToggleSidebar: () => setSidebarOpen((open) => !open),
  })

  // Auto-detect browser timezone and patch settings if still defaulting to UTC
  useEffect(() => {
    if (tzSyncedRef.current) return
    tzSyncedRef.current = true

    const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (!browserTz || browserTz === 'UTC') return

    fetch('/api/settings', { credentials: 'include' })
      .then(res => res.ok ? res.json() : null)
      .then(body => {
        if (body?.settings?.timezone === 'UTC') {
          fetch('/api/settings', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ timezone: browserTz }),
          }).catch(() => {})
        }
      })
      .catch(() => {})
  }, [])

  // Mount only one sidebar tree at a time. Relying on complementary Tailwind
  // classes allowed both copies to render when the Electron window had stale
  // responsive CSS at the desktop breakpoint.
  useEffect(() => {
    const updateNavigationViewport = () => {
      const next = navigationViewportForWidth(window.innerWidth)
      setNavigationViewport((prev) => {
        // Only (re)set the sidebar default when the viewport CLASS changes (or
        // first resolves): open on desktop, closed on mobile. This keeps a
        // manual collapse from being undone by same-class resize events.
        if (prev !== next) setSidebarOpen(next === 'desktop')
        return next
      })
    }

    updateNavigationViewport()
    window.addEventListener('resize', updateNavigationViewport)
    return () => window.removeEventListener('resize', updateNavigationViewport)
  }, [])

  const handleNewEvent = () => {
    // Dispatch an event that the page component can listen to
    window.dispatchEvent(new CustomEvent('openNewEventDialog'));
    setSidebarOpen(false)
  };

  const handleSidebarToggle = useCallback(() => {
    const nextOpen = !sidebarOpen
    setSidebarOpen(nextOpen)
    if (nextOpen) announceNavigationOpen()
  }, [sidebarOpen])

  return (
    <CalendarContext.Provider value={{ openNewEventDialog: handleNewEvent }}>
     <NavbarSlotProvider>
     <ContractNavProvider>
      {/* Paints the account background; draws no controls, so no height above the calendar. */}
      <AccountBackgroundProvider userId={user?.id}>
      {/* Recording lives here, above <main>, because Next.js keeps this layout
          mounted across route changes inside (app). That is what lets a lecture
          keep recording while the user checks their calendar — previously
          leaving /meetings unmounted the page and cancelled the session. */}
      <CreditsProvider owner={user?.id}>
      <RecordingProvider>
        <div className="scholarcal-shell flex h-[100dvh] flex-col bg-background safe-top">
          <Navbar onToggleSidebar={handleSidebarToggle} />
          <div className="flex flex-1 min-h-0 overflow-hidden">
            {navigationViewport === 'desktop' && (
              <div
                className={`shrink-0 overflow-hidden transition-[width] duration-200 ${
                  sidebarOpen ? 'w-[260px]' : 'w-0'
                }`}
              >
                <Sidebar onNewEvent={handleNewEvent} onNavigate={() => setSidebarOpen(false)} />
              </div>
            )}

            {navigationViewport === 'mobile' && (
              <div
                className={`shrink-0 overflow-hidden border-r transition-[width] duration-200 ${
                  sidebarOpen ? 'w-[85vw] max-w-[320px]' : 'w-0 border-r-0'
                }`}
              >
                <div className="h-full w-[85vw] max-w-[320px]">
                  <Sidebar onNewEvent={handleNewEvent} onNavigate={() => setSidebarOpen(false)} />
                </div>
              </div>
            )}

            <main className="flex-1 min-w-0 overflow-auto bg-background">
              {children}
            </main>
          </div>

          {navigationViewport === 'mobile' && (
            <Button
              type="button"
              size="icon"
              className="fixed left-4 z-[70] rounded-full shadow-lg"
              style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}
              aria-label={sidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={handleSidebarToggle}
            >
              {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </Button>
          )}

          <RecordingIndicator />
          <FloatingChatWidget />
          <ApprovalPrompt enabled={Boolean(user)} />
          {user && <Suspense fallback={null}><ContractInbox key={user.id} user={user.id} sidebarOpen={sidebarOpen} /></Suspense>}
          {/* Mounted once at the layout level: it listens at the document, so any
              control carrying data-shortcut is covered without wiring. */}
          <ShortcutHintBar />
          <KeyboardShortcutsHelp isOpen={shortcutsHelpOpen} onClose={() => setShortcutsHelpOpen(false)} />
          {/* The first-run intro walks between pages, so it lives in the shell. */}
          <WalkthroughHost
            onRevealSidebar={() => setSidebarOpen(true)}
            sidebarReady={navigationViewport !== 'unknown' && sidebarOpen}
            desktopSidebarOpen={navigationViewport === 'desktop' && sidebarOpen}
          />
        </div>
      </RecordingProvider>
      </CreditsProvider>
      </AccountBackgroundProvider>
     </ContractNavProvider>
     </NavbarSlotProvider>
    </CalendarContext.Provider>
  );
}
