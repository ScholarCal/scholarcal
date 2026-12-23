import { FeedbackBox } from "@/components/FeedbackBox";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Clock, Calendar, CalendarClock, Hash, Flag, ListChecks } from "lucide-react";
import { GettingStartedChecklist } from "@/components/onboarding/GettingStartedChecklist";
import { BirthdaySettingsCard } from "@/components/settings/BirthdaySettingsCard";
import { AiFeaturesCard } from "@/components/settings/AiFeaturesCard";
import type { Settings } from "@/types/settings";
import { BackgroundPicker } from '@/components/appearance/BackgroundPicker';

interface GeneralSettingsProps {
  settings: Settings;
  onUpdate: (settings: Partial<Settings>) => void;
}

/** 0 → "12 AM", 13 → "1 PM", 24 → "Midnight" (the exclusive end of the day). */
function formatHour(hour: number): string {
  if (hour === 24) return "Midnight";
  const suffix = hour >= 12 ? "PM" : "AM";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:00 ${suffix}`;
}

export function GeneralSettings({ settings, onUpdate }: GeneralSettingsProps) {
  return (
    <div className="space-y-6">
      {/* The optional setup the 4-screen intro leaves out (ONB-009), plus the
          feature tour and the intro replay. */}
      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-1 flex items-center gap-2">
          <ListChecks className="h-5 w-5" /> Getting started
        </h2>
        <p className="text-sm text-muted-foreground mb-3">
          Optional setup. Each item ticks itself off once it&apos;s done.
        </p>
        <GettingStartedChecklist variant="settings" />
      </Card>
      <FeedbackBox />

      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-1">Background</h2>
        <p className="text-sm text-muted-foreground mb-4">
          Choose a preset or upload your own image. Your selection syncs with the ScholarCal Chrome extension.
        </p>
        <BackgroundPicker />
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <Clock className="h-5 w-5" /> Time & Date
        </h2>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Time Zone</Label>
            <Select
              value={settings.timeZone}
              onValueChange={(value) => onUpdate({ timeZone: value })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="UTC">UTC</SelectItem>
                <SelectItem value="America/New_York">Eastern Time</SelectItem>
                <SelectItem value="America/Chicago">Central Time</SelectItem>
                <SelectItem value="America/Denver">Mountain Time</SelectItem>
                <SelectItem value="America/Los_Angeles">Pacific Time</SelectItem>
                <SelectItem value="Europe/London">London</SelectItem>
                <SelectItem value="Europe/Paris">Paris</SelectItem>
                <SelectItem value="Asia/Tokyo">Tokyo</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Time Format</Label>
            <Select
              value={settings.timeFormat}
              onValueChange={(value: '12' | '24') => onUpdate({ timeFormat: value })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="12">12-hour (1:00 PM)</SelectItem>
                <SelectItem value="24">24-hour (13:00)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      <BirthdaySettingsCard />

      <AiFeaturesCard />

      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <Calendar className="h-5 w-5" /> Calendar Display
        </h2>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Start of Week</Label>
            <Select
              value={settings.startOfWeek}
              onValueChange={(value: 'sunday' | 'monday') => onUpdate({ startOfWeek: value })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="sunday">Sunday</SelectItem>
                <SelectItem value="monday">Monday</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Scroll Direction</Label>
            <Select
              value={settings.calendarScrollDirection ?? 'vertical'}
              onValueChange={(value: 'vertical' | 'horizontal') => onUpdate({ calendarScrollDirection: value })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="vertical">Vertical: scroll up and down through months</SelectItem>
                <SelectItem value="horizontal">Horizontal: swipe side to side between months, weeks, and days</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <Label>Show Week Numbers</Label>
              <p className="text-sm text-muted-foreground">
                Display week numbers in calendar views
              </p>
            </div>
            <Switch
              checked={settings.showWeekNumbers}
              onCheckedChange={(checked) => onUpdate({ showWeekNumbers: checked })}
            />
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <Hash className="h-5 w-5" /> Event Display
        </h2>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <Label>Show Event Location</Label>
              <p className="text-sm text-muted-foreground">
                Display location in event previews
              </p>
            </div>
            <Switch
              checked={settings.showEventLocation}
              onCheckedChange={(checked) => onUpdate({ showEventLocation: checked })}
            />
          </div>

          <div className="flex items-center justify-between">
            <div>
              <Label>Show Event Description</Label>
              <p className="text-sm text-muted-foreground">
                Display description in event previews
              </p>
            </div>
            <Switch
              checked={settings.showEventDescription}
              onCheckedChange={(checked) => onUpdate({ showEventDescription: checked })}
            />
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <Flag className="h-5 w-5" /> Public Holidays
        </h2>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <Label>Show Public Holidays</Label>
              <p className="text-sm text-muted-foreground">
                Include selected public holiday calendar in your calendar views
              </p>
            </div>
            <Switch
              checked={settings.showPublicHolidays}
              onCheckedChange={(checked) => onUpdate({ showPublicHolidays: checked })}
            />
          </div>

          <div className="space-y-2">
            <Label>Holiday Calendar Country</Label>
            <Select
              value={settings.publicHolidayCalendarId}
              onValueChange={(value) => onUpdate({ publicHolidayCalendarId: value })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="en.usa#holiday@group.v.calendar.google.com">United States</SelectItem>
                <SelectItem value="en.uk#holiday@group.v.calendar.google.com">United Kingdom</SelectItem>
                <SelectItem value="en.canadian#holiday@group.v.calendar.google.com">Canada</SelectItem>
                <SelectItem value="en.australian#holiday@group.v.calendar.google.com">Australia</SelectItem>
                <SelectItem value="en.indian#holiday@group.v.calendar.google.com">India</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      {/* The assistant used to propose 9-10 then 10-11 because nothing told it
          otherwise — there were no scheduling preferences at all, while booking
          pages already gave external bookers a buffer. */}
      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <CalendarClock className="h-5 w-5" /> Scheduling
        </h2>
        <p className="text-sm text-muted-foreground mb-4">
          How the assistant spaces things when it picks times for you.
        </p>
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="schedule-over-clashes">Schedule over clashes</Label>
              <Switch id="schedule-over-clashes" checked={settings.scheduling?.scheduleOverClashes ?? false}
                onCheckedChange={scheduleOverClashes => onUpdate({ scheduling: { ...settings.scheduling, scheduleOverClashes } })} />
            </div>
            <Label>Breathing room between events</Label>
            <Select
              value={String(settings.scheduling?.bufferMinutes ?? 15)}
              onValueChange={(value) =>
                onUpdate({ scheduling: { ...settings.scheduling, bufferMinutes: Number(value) } })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">None — pack them back to back</SelectItem>
                <SelectItem value="5">5 minutes</SelectItem>
                <SelectItem value="10">10 minutes</SelectItem>
                <SelectItem value="15">15 minutes</SelectItem>
                <SelectItem value="30">30 minutes</SelectItem>
                <SelectItem value="60">1 hour</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              The assistant won&apos;t schedule anything this close to an event you already have.
              A time you ask for directly is still honoured.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Day starts at</Label>
              <Select
                value={String(settings.scheduling?.dayStartHour ?? 9)}
                onValueChange={(value) =>
                  onUpdate({ scheduling: { ...settings.scheduling, dayStartHour: Number(value) } })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 24 }, (_, hour) => (
                    <SelectItem key={hour} value={String(hour)}>{formatHour(hour)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Day ends at</Label>
              <Select
                value={String(settings.scheduling?.dayEndHour ?? 21)}
                onValueChange={(value) =>
                  onUpdate({ scheduling: { ...settings.scheduling, dayEndHour: Number(value) } })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 24 }, (_, index) => index + 1).map((hour) => (
                    <SelectItem key={hour} value={String(hour)}>{formatHour(hour)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {(settings.scheduling?.dayEndHour ?? 21) <= (settings.scheduling?.dayStartHour ?? 9) && (
            <p className="text-xs text-destructive">
              The day has to end after it starts, or there is no time left to schedule into.
            </p>
          )}

          <div className="space-y-2">
            <Label>Most hours to fill in one day</Label>
            <Select
              value={String(settings.scheduling?.maxDailyScheduledHours ?? 8)}
              onValueChange={(value) =>
                onUpdate({ scheduling: { ...settings.scheduling, maxDailyScheduledHours: Number(value) } })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[2, 4, 6, 8, 10, 12].map((hours) => (
                  <SelectItem key={hours} value={String(hours)}>{hours} hours</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Keeps a long list of tasks from landing on a single day instead of spreading out.
            </p>
          </div>
        </div>
      </Card>

    </div>
  );
}
