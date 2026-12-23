'use client';

/** Valid ?tab= values, mirroring the TabsTrigger list below. */
const SETTINGS_TABS = [
  'general',
  'integrations',
  'connectors',
  'booking',
  'account',
  'notifications',
  'feed',
  'organizations',
  'rules',
  'agents',
  'api-keys',
  'billing',
  'credits',
] as const as readonly string[]

import { useCredits } from '../credits/Credits'
import { CreditsPanel } from '../credits/CreditsPanel'
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Loader2, Save, RotateCcw, LogOut } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { GeneralSettings } from './GeneralSettings';
import { NotificationSettings } from './NotificationSettings';
import { OrganizationsSettings } from './OrganizationsSettings';
import { AccountSettings } from './AccountSettings';
import { IntegrationsSettings } from './IntegrationsSettings';
import { CalendarFeedSettings } from './CalendarFeedSettings';
import { RulesSettings } from './RulesSettings';
import { BillingSettings } from './BillingSettings';
import { AgentPairingSettings } from './AgentPairingSettings';
import { ApiKeysSettings } from './ApiKeysSettings';
import { MachinesSettings } from './MachinesSettings';
import { BookingPageBrandingControls } from '@/components/booking/BookingPageBrandingControls';
import { McpConnectorsSettings } from '@/components/mcp/McpConnectorsSettings';
import { useAuth } from '@/providers/AuthProvider';
import type { Settings } from '@/types/settings';
import { changedLocalToServer, serverToLocal } from '@/lib/settings/mappers';
import type { UserSettings } from '@/lib/settings/schema';

// ── Default local settings ─────────────────────────────────────────────────────

const LOCAL_FALLBACK: Settings = {
  scheduling: {
    bufferMinutes: 15,
    dayStartHour: 9,
    dayEndHour: 21,
    maxDailyScheduledHours: 8,
  },
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  startOfWeek: 'sunday',
  calendarScrollDirection: 'vertical',
  timeFormat: '12',
  showWeekNumbers: false,
  enableReminders: true,
  darkMode: false,
  showEventLocation: true,
  showEventDescription: true,
  notifications: {
    enabled: true,
    channels: { email: false, push: false, sms: false },
    defaultTiming: [
      { value: 10,   enabled: true  },
      { value: 30,   enabled: true  },
      { value: 60,   enabled: false },
      { value: 1440, enabled: false },
    ],
    syncedEventReminders: true,
  },
  profile:  { name: '', email: '', language: 'en' },
  security: { twoFactorEnabled: false, lastPasswordChange: new Date().toISOString(), sessionTimeout: 30 },
  showPublicHolidays: false,
  publicHolidayCalendarId: 'en.usa#holiday@group.v.calendar.google.com',
}

// ── SettingsPage ───────────────────────────────────────────────────────────────

export function SettingsPage() {
  // Honour ?tab= so other surfaces can deep-link to a specific settings tab.
  // Several already tried to (the Calendly callback redirects to
  // ?tab=integrations, and the agent setup page points at API Keys); without
  // this the param was silently ignored and everyone landed on General.
  const searchParams = useSearchParams()
  const requestedTab = searchParams?.get('tab') ?? ''
  const { data: credits, refresh } = useCredits()
  const initialTab = SETTINGS_TABS.includes(requestedTab) && (requestedTab !== 'credits' || credits)
    ? requestedTab : 'general'
  const [tab, setTab] = useState(initialTab)
  useEffect(() => { setTab(initialTab) }, [initialTab])
  function selectTab(value: string) {
    setTab(value)
    if (value === 'credits') refresh()
    // Keep a second click on the sidebar deep link working after leaving this tab.
    if (requestedTab === 'credits' && value !== 'credits') {
      const url = new URL(window.location.href)
      url.searchParams.set('tab', value)
      window.history.replaceState(null, '', url)
    }
  }

  const { signOut, user } = useAuth()
  const supabase = useMemo(() => createClient(), [])
  const [settings, setSettings] = useState<Settings>(LOCAL_FALLBACK)
  const [loading, setLoading]   = useState(true)
  const [saving,  setSaving]    = useState(false)
  const initial = useRef<Settings>(LOCAL_FALLBACK)

  const isDirty = JSON.stringify(settings) !== JSON.stringify(initial.current)

  // Load settings from server on mount
  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/settings', { credentials: 'include' })
        if (!res.ok || cancelled) return
        const body = await res.json()
        const fromServer = serverToLocal(body.settings as UserSettings)
        const merged: Settings = { ...LOCAL_FALLBACK, ...fromServer }
        if (!cancelled) {
          setSettings(merged)
          initial.current = merged
        }
      } catch {
        // Network error or unauthenticated — fall back silently to defaults
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [])

  // Profile name/email aren't tracked in user_settings — they live on the
  // Supabase auth user itself. Fill them in once, without clobbering an
  // in-progress edit.
  useEffect(() => {
    if (!user) return
    setSettings(prev => {
      if (prev.profile.name || prev.profile.email) return prev
      const profile = {
        ...prev.profile,
        name: typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : '',
        email: user.email ?? '',
      }
      initial.current = { ...initial.current, profile }
      return { ...prev, profile }
    })
  }, [user])

  const handleUpdate = useCallback((patch: Partial<Settings>) => {
    setSettings(prev => ({ ...prev, ...patch }))
  }, [])

  /**
   * Phone verification/removal writes `notify_sms` immediately through its
   * dedicated API. Keep both the visible form and its dirty-tracking baseline
   * aligned without marking unrelated unsaved settings as persisted.
   */
  const handleSmsEnabledPersisted = useCallback((enabled: boolean) => {
    const withSms = (source: Settings): Settings => ({
      ...source,
      notifications: {
        ...source.notifications,
        channels: { ...source.notifications.channels, sms: enabled },
      },
    })
    initial.current = withSms(initial.current)
    setSettings(current => withSms(current))
  }, [])

  const handleSave = async () => {
    setSaving(true)
    try {
      const payload = changedLocalToServer(settings, initial.current)
      if (Object.keys(payload).length > 0) {
        const res = await fetch('/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(payload),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(body.error ?? `Error ${res.status}`)
        }
      }

      // Name isn't a user_settings column — it lives on the auth user's own
      // metadata (same place invitations/agent replies read it from).
      if (settings.profile.name !== initial.current.profile.name) {
        const { error: nameError } = await supabase.auth.updateUser({
          data: { full_name: settings.profile.name },
        })
        if (nameError) throw nameError
      }

      initial.current = settings
      toast({ title: 'Settings saved', description: 'Your preferences have been updated.' })
    } catch (err) {
      toast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Could not save settings.',
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  const handleReset = () => {
    setSettings(initial.current)
  }

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <div className="mb-6 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Settings</h1>

        <div className="flex items-center gap-2">
          {/* Save / Reset actions — only visible when there are unsaved changes */}
          {!loading && isDirty && (
            <>
              <Button variant="ghost" size="sm" onClick={handleReset} className="gap-1.5">
                <RotateCcw className="h-3.5 w-3.5" /> Reset
              </Button>
              <Button size="sm" onClick={handleSave} disabled={saving} className="gap-1.5">
                {saving
                  ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  : <Save className="h-3.5 w-3.5" />}
                Save changes
              </Button>
            </>
          )}

          {/* Theme controls moved to Account > Theme */}
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => signOut()}>
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">
          <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading settings…
        </div>
      ) : (
        <Tabs value={tab === 'credits' && !credits ? 'general' : tab} onValueChange={selectTab} className="space-y-6">
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="general" data-tour="settings-general">General</TabsTrigger>
            <TabsTrigger value="integrations" data-tour="settings-integrations">Integrations</TabsTrigger>
            <TabsTrigger value="connectors" data-tour="settings-connectors">Connectors</TabsTrigger>
            <TabsTrigger value="booking">Booking page</TabsTrigger>
            <TabsTrigger value="account" data-tour="settings-account">Account</TabsTrigger>
            <TabsTrigger value="notifications" data-tour="settings-notifications">Notifications</TabsTrigger>
            <TabsTrigger value="feed">Calendar Feed</TabsTrigger>
            <TabsTrigger value="organizations">Organizations</TabsTrigger>
            <TabsTrigger value="rules" data-tour="settings-rules">AI Rules</TabsTrigger>
            <TabsTrigger value="agents" data-tour="settings-agents">Agents</TabsTrigger>
            <TabsTrigger value="api-keys">API Keys</TabsTrigger>
            <TabsTrigger value="billing" data-tour="settings-billing">Billing</TabsTrigger>
            {credits && <TabsTrigger value="credits">Credits &amp; usage</TabsTrigger>}
          </TabsList>

          <TabsContent value="general">
            <GeneralSettings settings={settings} onUpdate={handleUpdate} />
          </TabsContent>

          <TabsContent value="integrations">
            <IntegrationsSettings />
          </TabsContent>

          <TabsContent value="connectors">
            <McpConnectorsSettings />
          </TabsContent>

          <TabsContent value="booking">
            <BookingPageBrandingControls />
          </TabsContent>

          <TabsContent value="account">
            <AccountSettings settings={settings} onUpdate={handleUpdate} />
          </TabsContent>

          <TabsContent value="notifications">
            <NotificationSettings
              settings={settings}
              onUpdate={handleUpdate}
              onSmsEnabledPersisted={handleSmsEnabledPersisted}
            />
          </TabsContent>

          <TabsContent value="feed">
            <CalendarFeedSettings />
          </TabsContent>

          <TabsContent value="organizations">
            <OrganizationsSettings />
          </TabsContent>

          <TabsContent value="rules">
            <RulesSettings />
          </TabsContent>

          <TabsContent value="agents" className="space-y-6">
            <MachinesSettings />
            <AgentPairingSettings />
          </TabsContent>

          <TabsContent value="api-keys">
            <ApiKeysSettings />
          </TabsContent>

          <TabsContent value="billing">
            <BillingSettings />
          </TabsContent>
          {credits && <TabsContent value="credits"><CreditsPanel /></TabsContent>}
        </Tabs>
      )}
    </div>
  )
}
