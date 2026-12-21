'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MessageSquareText,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/components/ui/use-toast'
import {
  formatPhoneForDisplay,
  isValidPhoneInput,
  normalizePhoneForApi,
  type SmsPhoneStatus,
} from '@/lib/notifications/phoneUi'

type Mode = 'manage' | 'enter' | 'verify'

type SmsPhoneSettingsProps = {
  notificationsEnabled: boolean
  smsEnabled: boolean
  onSmsPreferenceChange: (enabled: boolean) => void
  onSmsEnabledPersisted?: (enabled: boolean) => void
  onPhoneStatusChanged?: () => void
}

async function responseBody(response: Response): Promise<Record<string, any>> {
  return response.json().catch(() => ({}))
}

export function SmsPhoneSettings({
  notificationsEnabled,
  smsEnabled,
  onSmsPreferenceChange,
  onSmsEnabledPersisted,
  onPhoneStatusChanged,
}: SmsPhoneSettingsProps) {
  const [status, setStatus] = useState<SmsPhoneStatus | null>(null)
  const [mode, setMode] = useState<Mode>('enter')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [cooldown, setCooldown] = useState(0)

  const applyStatus = useCallback((next: SmsPhoneStatus) => {
    setStatus(next)
    setPhone(next.phone_number ?? '')
    setCooldown(next.verification.resend_available_in_seconds)
    setMode(next.verification.pending ? 'verify' : next.status === 'verified' ? 'manage' : 'enter')
  }, [])

  const loadStatus = useCallback(async () => {
    setError(null)
    try {
      const response = await fetch('/api/settings/phone', { credentials: 'include' })
      const body = await responseBody(response)
      if (!response.ok) throw new Error(body.error ?? 'Could not load SMS settings')
      applyStatus(body as SmsPhoneStatus)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load SMS settings')
    } finally {
      setLoading(false)
    }
  }, [applyStatus])

  useEffect(() => { void loadStatus() }, [loadStatus])

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setInterval(() => setCooldown((current) => Math.max(0, current - 1)), 1_000)
    return () => window.clearInterval(timer)
  }, [cooldown > 0])

  const requestCode = async (isResend = false) => {
    const normalized = normalizePhoneForApi(phone)
    if (!isValidPhoneInput(phone)) {
      setError('Enter a valid number with a country code, such as +1 650 719 4643.')
      return
    }
    if (!isResend && !consent) {
      setError('Confirm the SMS consent disclosure before requesting a code.')
      return
    }

    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/settings/phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ phone_number: normalized, consent: true }),
      })
      const body = await responseBody(response)
      if (!response.ok) {
        if (typeof body.retry_after_seconds === 'number') setCooldown(body.retry_after_seconds)
        throw new Error(body.error ?? 'Could not send the verification code')
      }

      setPhone(body.phone_number)
      setCode('')
      setCooldown(body.resend_available_in_seconds ?? 60)
      setMode('verify')
      setStatus((current) => ({
        status: 'pending',
        phone_number: body.phone_number,
        verified_at: null,
        opted_in_at: current?.opted_in_at ?? null,
        opted_out_at: null,
        sms_enabled: false,
        verification: {
          pending: true,
          expires_at: body.expires_at ?? null,
          attempts_remaining: body.attempts_allowed ?? 5,
          resend_available_in_seconds: body.resend_available_in_seconds ?? 60,
        },
      }))
      toast({
        title: isResend ? 'New code sent' : 'Check your phone',
        description: `We sent a six-digit code to ${formatPhoneForDisplay(body.phone_number)}.`,
      })
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not send the verification code')
    } finally {
      setBusy(false)
    }
  }

  const verifyCode = async () => {
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the complete six-digit code.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/settings/phone', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ code, enable_sms_reminders: notificationsEnabled }),
      })
      const body = await responseBody(response)
      if (!response.ok) {
        const attempts = typeof body.attempts_remaining === 'number'
          ? ` ${body.attempts_remaining} attempt${body.attempts_remaining === 1 ? '' : 's'} remaining.`
          : ''
        throw new Error(`${body.error ?? 'Could not verify the code'}${attempts}`)
      }

      applyStatus(body as SmsPhoneStatus)
      onSmsEnabledPersisted?.(body.sms_enabled === true)
      onPhoneStatusChanged?.()
      toast({
        title: 'Phone verified',
        description: body.sms_enabled
          ? 'ScholarCal SMS reminders are ready.'
          : 'Turn on notifications when you are ready to receive SMS reminders.',
      })
    } catch (verifyError) {
      setError(verifyError instanceof Error ? verifyError.message : 'Could not verify the code')
    } finally {
      setBusy(false)
    }
  }

  const removePhone = async () => {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/settings/phone', { method: 'DELETE', credentials: 'include' })
      const body = await responseBody(response)
      if (!response.ok) throw new Error(body.error ?? 'Could not remove the phone number')
      applyStatus(body as SmsPhoneStatus)
      setPhone('')
      setCode('')
      setConsent(false)
      onSmsEnabledPersisted?.(false)
      onPhoneStatusChanged?.()
      toast({ title: 'Phone removed', description: 'SMS reminders are now off.' })
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Could not remove the phone number')
    } finally {
      setBusy(false)
    }
  }

  const startChangingNumber = () => {
    setMode('enter')
    setPhone('')
    setCode('')
    setConsent(false)
    setError(null)
  }

  const verified = status?.status === 'verified'
  const optedOut = Boolean(status?.opted_out_at)

  return (
    <div className="rounded-lg border border-border p-4 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-2">
          <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <Label htmlFor="sms-notifications">SMS Notifications</Label>
            <p className="text-xs text-muted-foreground">
              Get assignment, event, meeting, and appointment reminders by text.
            </p>
          </div>
        </div>
        <Switch
          id="sms-notifications"
          checked={Boolean(smsEnabled && verified && !optedOut)}
          onCheckedChange={onSmsPreferenceChange}
          disabled={loading || !notificationsEnabled || !verified || optedOut}
          aria-label="SMS notifications"
        />
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" /> Checking phone status…
        </div>
      ) : (
        <>
          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Couldn&apos;t update SMS settings</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {optedOut && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>SMS is paused</AlertTitle>
              <AlertDescription>
                You replied STOP, so neither ScholarCal nor this toggle can send texts. Reply START to the
                ScholarCal number, then refresh your status here.
                <Button type="button" variant="link" size="sm" className="ml-1 h-auto p-0" onClick={() => void loadStatus()}>
                  <RefreshCw className="mr-1 h-3 w-3" /> Refresh
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {mode === 'manage' && verified && status?.phone_number && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted/40 p-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{formatPhoneForDisplay(status.phone_number)}</span>
                  <Badge variant="secondary" className="gap-1">
                    <CheckCircle2 className="h-3 w-3 text-emerald-600" /> Verified
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Change the switch above, then use Save changes at the top of Settings.
                </p>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={startChangingNumber} disabled={busy}>
                  <Pencil className="mr-1.5 h-3.5 w-3.5" /> Change
                </Button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button type="button" variant="ghost" size="sm" disabled={busy}>
                      <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Remove
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Remove this phone number?</AlertDialogTitle>
                      <AlertDialogDescription>
                        ScholarCal will disable SMS reminders and erase this number&apos;s verification and consent state.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Keep number</AlertDialogCancel>
                      <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => void removePhone()}>
                        Remove number
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </div>
          )}

          {mode === 'enter' && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="sms-phone-number">Mobile phone number</Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    id="sms-phone-number"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="+1 650 719 4643"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    disabled={busy}
                  />
                  <Button type="button" onClick={() => void requestCode(false)} disabled={busy || !phone.trim() || !consent}>
                    {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Send code
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  US and Canadian numbers may be entered normally. Other numbers must begin with their country code.
                </p>
              </div>

              <div className="flex items-start gap-2 rounded-md border bg-muted/30 p-3">
                <Checkbox
                  id="sms-consent"
                  checked={consent}
                  onCheckedChange={(checked) => setConsent(checked === true)}
                  disabled={busy}
                  className="mt-0.5"
                />
                <Label htmlFor="sms-consent" className="text-xs font-normal leading-relaxed">
                  I agree to receive recurring automated SMS calendar reminders from ScholarCal at this number.
                  Message frequency varies. Message and data rates may apply. Reply HELP for help or STOP to
                  unsubscribe. See our{' '}
                  <Link href="/terms" className="underline underline-offset-2">Terms</Link> and{' '}
                  <Link href="/privacy" className="underline underline-offset-2">Privacy Policy</Link>.
                </Label>
              </div>

              {verified && (
                <Button type="button" variant="ghost" size="sm" onClick={() => { setMode('manage'); setPhone(status?.phone_number ?? '') }}>
                  Cancel
                </Button>
              )}
            </div>
          )}

          {mode === 'verify' && status?.phone_number && (
            <div className="space-y-3">
              <div>
                <Label htmlFor="sms-verification-code">Enter the six-digit code</Label>
                <p className="mt-1 text-xs text-muted-foreground">
                  Sent to {formatPhoneForDisplay(status.phone_number)}. The code expires after 10 minutes.
                </p>
              </div>
              <InputOTP
                id="sms-verification-code"
                maxLength={6}
                value={code}
                onChange={setCode}
                inputMode="numeric"
                disabled={busy}
                aria-label="Six-digit SMS verification code"
              >
                <InputOTPGroup>
                  {[0, 1, 2, 3, 4, 5].map((index) => <InputOTPSlot key={index} index={index} />)}
                </InputOTPGroup>
              </InputOTP>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => void verifyCode()} disabled={busy || code.length !== 6}>
                  {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Verify and enable SMS
                </Button>
                <Button type="button" variant="outline" onClick={() => void requestCode(true)} disabled={busy || cooldown > 0}>
                  {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
                </Button>
                <Button type="button" variant="ghost" onClick={startChangingNumber} disabled={busy}>
                  Use a different number
                </Button>
              </div>
            </div>
          )}

          {!notificationsEnabled && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Turn on Enable Notifications above before enabling the SMS channel.
            </p>
          )}
        </>
      )}
    </div>
  )
}
