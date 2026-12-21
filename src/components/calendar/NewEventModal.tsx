import { EventShareButton } from './EventShareButton'
import { EventParticipants } from '@/lib/calendar/EventParticipants'
import { eventEditRange, moveEventStart } from '@/lib/calendar/eventEdit';
import { EventSaveFeedback } from './EventSaveFeedback';
import { VideoMeetingPicker } from './VideoMeetingPicker'
import { Bell, Bot, MapPin, Repeat } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useEffect, useRef, useState } from "react";
import { safeConferenceHref, type Event } from "@/types/event";
import { EventStatus } from "@/types/event";
import { PERSONAL_CALENDAR_ID, type SharedCalendar } from "@/components/SharedCalendarsSidebar";
import { ParticipantsCombobox, type SelectedContact } from "./ParticipantsCombobox";
import { DelegationForm, getDefaultDelegationParams, type DelegationParams } from "./DelegationForm";
import { CourseColorPin } from "./CourseColorPin";
import { useNotificationChannels } from "@/hooks/useNotificationChannels";
import {
  reminderChannelRegistry,
  type ReminderChannel,
} from "@/lib/notifications/reminderChannels";

type ReminderMode = 'settings' | 'custom' | 'none' | 'unchanged';

export type DelegationData = {
  title: string
  participants: SelectedContact[]
  params: DelegationParams
}

export type NewEventInput = Omit<Event, "id" | "created_at" | "updated_at" | "user_id"> & {
  addMeet?: boolean
  addTeams?: boolean
  addZoom?: boolean
  target_providers?: Array<'google' | 'microsoft'>
  attendees?: string[]
  availability_override?: boolean
}

export type InviteToEventData = {
  eventId: string
  title: string
  startTime: string
  endTime: string
  participants: SelectedContact[]
}

interface NewEventModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (eventData: NewEventInput) => Promise<void>;
  onUpdate?: (eventId: string, eventData: NewEventInput) => Promise<void>;
  onDelete?: (eventId: string) => Promise<void>;
  onDelegate?: (data: DelegationData) => Promise<void>;
  onInviteToEvent?: (data: InviteToEventData) => Promise<void>;
  defaultDate?: Date;
  userId: string;
  mode?: 'create' | 'edit';
  initialEvent?: Event | null;
  readOnly?: boolean;
  calendarOptions?: SharedCalendar[];
  defaultCalendarId?: string | null;
}

export function NewEventModal({
  isOpen,
  onClose,
  onSave,
  onUpdate,
  onDelete,
  onDelegate,
  onInviteToEvent,
  defaultDate,
  userId,
  mode = 'create',
  initialEvent = null,
  readOnly = false,
  calendarOptions = [],
  defaultCalendarId = null,
}: NewEventModalProps) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [allDay, setAllDay] = useState(false);
  const [time, setTime] = useState("09:00");
  const [endTime, setEndTime] = useState("10:00");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState('#3B82F6');
  const [tagsInput, setTagsInput] = useState('');
  const [reminderMode, setReminderMode] = useState<ReminderMode>('settings');
  const [reminderMinutesBefore, setReminderMinutesBefore] = useState(30);
  const [notificationChannel, setNotificationChannel] = useState<ReminderChannel>('in_app');
  const { readinessFor } = useNotificationChannels();
  const notificationChannelHint = readinessFor(notificationChannel)?.missing ?? null;
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrenceFrequency, setRecurrenceFrequency] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('weekly');
  const [recurrenceInterval, setRecurrenceInterval] = useState(1);
  const [recurrenceEndDate, setRecurrenceEndDate] = useState("");
  const [status, setStatus] = useState<EventStatus>('scheduled');
  const [calendarId, setCalendarId] = useState<string>(PERSONAL_CALENDAR_ID);
  const [isDelegated, setIsDelegated] = useState(false);
  const [participants, setParticipants] = useState<SelectedContact[]>([]);
  const [delegationParams, setDelegationParams] = useState<DelegationParams>(getDefaultDelegationParams());
  const joinUrl = safeConferenceHref(initialEvent?.conference_link)
  const [videoMeeting, setVideoMeeting] = useState<'none' | 'meet' | 'teams' | 'zoom'>('none');
  const [inviting, setInviting] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState<Error | null>(null);

  useEffect(() => { setSaveError(null) }, [isOpen, initialEvent, date, endDate, time, endTime, allDay, calendarId]);

  const changeStart = (nextDate: string, nextTime: string) => {
    if (!allDay) {
      const moved = moveEventStart({ date, time, endDate, endTime }, nextDate, nextTime);
      if (moved) { setEndDate(moved.endDate); setEndTime(moved.endTime); }
    } else if (!endDate || endDate < nextDate) setEndDate(nextDate);
    setDate(nextDate);
    setTime(nextTime);
  };

  useEffect(() => {
    if (!isOpen) return;

    const dateToUse = defaultDate || new Date();
    const fallbackDate = new Date(dateToUse.getTime() - dateToUse.getTimezoneOffset() * 60000)
      .toISOString()
      .split('T')[0];

    const toLocalDate = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split('T')[0];

    if (mode === 'edit' && initialEvent) {
      const start = new Date(initialEvent.start_time);
      const isAllDay = Boolean((initialEvent as any).all_day);
      setTitle(initialEvent.title ?? '');
      setDate(toLocalDate(start));
      setTime(`${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`);
      const end = new Date(initialEvent.end_time);
      setEndTime(`${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`);
      setAllDay(isAllDay);
      // Stored all-day end is the exclusive next-midnight; show the inclusive
      // last day so a one-day all-day event reads as start === end.
      const endDay = new Date(end);
      if (isAllDay) endDay.setDate(endDay.getDate() - 1);
      setEndDate(toLocalDate(endDay));
      setLocation(initialEvent.location ?? '');
      setDescription(initialEvent.description ?? '');
      setColor((initialEvent as any).color ?? '#3B82F6');
      setTagsInput(((initialEvent as any).tags ?? []).join(', '));
      setReminderMode('unchanged');
      setReminderMinutesBefore(30);
      setNotificationChannel('in_app');
      setIsRecurring(Boolean(initialEvent.is_recurring));
      setStatus((initialEvent.status as EventStatus) ?? 'scheduled');
      setCalendarId(initialEvent.shared_calendar_id ?? PERSONAL_CALENDAR_ID);
      setVideoMeeting('none');
      setIsDelegated(false);
      setParticipants([]);
      setDelegationParams(getDefaultDelegationParams());
    } else {
      setTitle('');
      setDate(fallbackDate);
      setEndDate(fallbackDate);
      setAllDay(false);
      setTime('09:00');
      setEndTime('10:00');
      setLocation('');
      setDescription('');
      setColor('#3B82F6');
      setTagsInput('');
      setReminderMode('settings');
      setReminderMinutesBefore(30);
      setNotificationChannel('in_app');
      setIsRecurring(false);
      setRecurrenceFrequency('weekly');
      setRecurrenceInterval(1);
      setRecurrenceEndDate('');
      setStatus('scheduled');
      setCalendarId(defaultCalendarId ?? PERSONAL_CALENDAR_ID);
      setIsDelegated(false);
      setParticipants([]);
      setDelegationParams(getDefaultDelegationParams());
      setVideoMeeting('none');
    }
  }, [isOpen, mode, initialEvent, defaultDate, defaultCalendarId]);

  const handleInvite = async () => {
    if (!onInviteToEvent || !initialEvent?.id) return
    const invitable = participants.filter((participant) => participant.email)
    if (invitable.length === 0) return
    setInviting(true)
    try {
      await onInviteToEvent({
        eventId: initialEvent.id,
        title: title || initialEvent.title || 'Event',
        startTime: initialEvent.start_time,
        endTime: initialEvent.end_time,
        participants: invitable,
      })
      setParticipants([])
    } catch (error) {
      console.error('Error inviting participants:', error)
    } finally {
      setInviting(false)
    }
  };

  const handleSubmit = async (allowOverlap = false) => {
    if (savingRef.current || readOnly) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      if (!title.trim()) throw new Error('Title is required.');
      // Delegation path
      if (isDelegated && onDelegate) {
        await onDelegate({ title, participants, params: delegationParams });
        onClose();
        return;
      }

      const times = eventEditRange({ date, time, endDate, endTime, allDay });

      // Format the recurrence data if needed
      const recurrenceData = isRecurring ? {
        frequency: recurrenceFrequency,
        interval: recurrenceInterval,
        endDate: recurrenceEndDate ? new Date(recurrenceEndDate).toISOString() : undefined
      } : undefined;

      const tags = tagsInput
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean)

      const reminderSchedule = reminderMode === 'custom'
        ? [{ offset_minutes: reminderMinutesBefore, channel: notificationChannel }]
        : reminderMode === 'none'
          ? []
          : undefined

      const attendeeEmails = Array.from(new Set(
        participants
          .map((participant) => participant.email?.trim().toLowerCase())
          .filter((email): email is string => Boolean(email)),
      ))

      // Create the event data matching the database schema
      const eventData = {
        ...(allowOverlap ? { availability_override: true } : {}),
        title,
        start_time: times.start_time,
        end_time: times.end_time,
        all_day: allDay,
        description,
        location,
        color,
        tags,
        ...(reminderSchedule !== undefined ? { reminder_schedule: reminderSchedule } : {}),
        status: status as EventStatus,
        shared_calendar_id: calendarId === PERSONAL_CALENDAR_ID ? null : calendarId,
        is_recurring: isRecurring,
        recurrence_rule: recurrenceData ? JSON.stringify(recurrenceData) : undefined,
        attendees: attendeeEmails,
        ...(videoMeeting === 'meet'
          ? { addMeet: true, target_providers: ['google' as const] }
          : videoMeeting === 'teams'
            ? { addTeams: true, target_providers: ['microsoft' as const] }
            : videoMeeting === 'zoom' ? { addZoom: true } : {}),
      };

      if (mode === 'edit' && initialEvent?.id && onUpdate) {
        await onUpdate(initialEvent.id, eventData);
      } else {
        await onSave(eventData);
      }
      onClose();
    } catch (error) {
      setSaveError(error instanceof Error ? error : new Error('Could not save the event.'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-[500px]"
        onPointerDownOutside={saving ? (event) => event.preventDefault() : onClose}
      >
        <DialogHeader>
          <DialogTitle>{isDelegated ? 'Delegate Booking' : mode === 'edit' ? 'Edit Event' : 'Create New Event'}</DialogTitle>
          <DialogDescription>
            {isDelegated
              ? 'Your agent will negotiate the best time with participants.'
              : readOnly
              ? 'You have view-only access to this shared calendar event.'
              : mode === 'edit'
              ? 'Update event details, reminders, and recurrence settings.'
              : 'Add an event to your schedule with time, reminder, and optional recurrence details.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-6 py-4">
          {(calendarOptions.length > 0 || mode === 'edit') && (
            <div className="space-y-2">
              <Label>Calendar</Label>
              <Select
                value={calendarId}
                onValueChange={(value) => {
                  setCalendarId(value)
                  if (value !== PERSONAL_CALENDAR_ID) setVideoMeeting('none')
                }}
                disabled={readOnly}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={PERSONAL_CALENDAR_ID}>Personal</SelectItem>
                  {calendarOptions.map((calendar) => (
                    <SelectItem key={calendar.id} value={calendar.id}>
                      {calendar.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-2">
            <Label>Title</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Event title"
              disabled={readOnly}
            />
          </div>

          {mode === 'edit' && initialEvent && !readOnly && <EventShareButton event={initialEvent} />}

          {mode === 'edit' && initialEvent && (
            <EventParticipants key={initialEvent.id} id={initialEvent.owned_user_event_id ?? initialEvent.id} readOnly={readOnly} />
          )}
          {!readOnly && (
            <div className="space-y-2">
              <Label>{mode === 'edit' ? 'Invite by email or agent' : 'Participants'}</Label>
              <ParticipantsCombobox value={participants} onChange={setParticipants} />
              {mode === 'edit' && onInviteToEvent && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="w-full gap-2"
                    disabled={inviting || !participants.some((p) => p.email)}
                    onClick={handleInvite}
                  >
                    <Bot className="h-4 w-4" />
                    {inviting ? 'Sending invites…' : 'Invite & let agents negotiate'}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Paired agents negotiate the time automatically; everyone else gets an email invitation.
                  </p>
                </>
              )}
            </div>
          )}

          {mode === 'create' && (
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Bot className="h-4 w-4" />
                <Label>Delegate to Agent</Label>
              </div>
              <Switch
                checked={isDelegated}
                onCheckedChange={setIsDelegated}
                disabled={!participants.some(p => p.email)}
              />
            </div>
          )}

          {isDelegated ? (
            <DelegationForm value={delegationParams} onChange={setDelegationParams} />
          ) : (
          <>
          <div className="flex items-center justify-between">
            <Label>All day / multi-day</Label>
            <Switch
              checked={allDay}
              onCheckedChange={(checked) => {
                setAllDay(checked)
                // Keep the end on or after the start when toggling.
                if (checked && (!endDate || endDate < date)) setEndDate(date)
              }}
              disabled={readOnly}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>Start date</Label>
              <Input
                type="date"
                value={date}
                onChange={(e) => {
                  changeStart(e.target.value, time)
                }}
                disabled={readOnly}
              />
            </div>
            <div className="space-y-2">
              <Label>End date</Label>
              <Input
                type="date"
                value={endDate}
                min={date}
                onChange={(e) => setEndDate(e.target.value)}
                disabled={readOnly}
              />
            </div>
          </div>

          {!allDay && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Start</Label>
                <Input
                  type="time"
                  value={time}
                  onChange={(e) => changeStart(date, e.target.value)}
                  disabled={readOnly}
                />
              </div>
              <div className="space-y-2">
                <Label>End</Label>
                <Input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  disabled={readOnly}
                />
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label className="flex items-center gap-2">
              <MapPin className="h-4 w-4" /> Location
            </Label>
            <Input 
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Add location"
              disabled={readOnly}
            />
          </div>

          {joinUrl && (
            <Button variant="outline" size="sm" asChild>
              <a href={joinUrl} target="_blank" rel="noopener noreferrer">Join meeting</a>
            </Button>
          )}
          {!readOnly && calendarId === PERSONAL_CALENDAR_ID && (
            <VideoMeetingPicker value={videoMeeting} onChange={setVideoMeeting} />
          )}

          <div className="space-y-2">
            <Label>Description</Label>
            <Textarea 
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Add description"
              disabled={readOnly}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Highlight Color</Label>
              <Input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-10 p-1"
                aria-label="Event highlight color"
                disabled={readOnly}
              />
              {/* Only appears for coursework. A term of one class is around
                  forty-five meetings, so recolouring it one event at a time is
                  not a real option. */}
              <CourseColorPin title={title} color={color} disabled={readOnly} />
            </div>
            <div className="space-y-2">
              <Label>Tags</Label>
              <Input
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="e.g. school, urgent"
                disabled={readOnly}
              />
              <p className="text-xs text-muted-foreground">Comma-separated tags</p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label className="flex items-center gap-2">
                <Bell className="h-4 w-4" /> Reminders & Notifications
              </Label>
              <Select
                value={reminderMode}
                onValueChange={(value: ReminderMode) => setReminderMode(value)}
                disabled={readOnly}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {mode === 'create' ? (
                    <SelectItem value="settings">Use defaults from Settings</SelectItem>
                  ) : (
                    <SelectItem value="unchanged">Keep current reminders</SelectItem>
                  )}
                  <SelectItem value="custom">Custom reminder</SelectItem>
                  <SelectItem value="none">No reminders</SelectItem>
                </SelectContent>
              </Select>
              {reminderMode === 'settings' && (
                <p className="text-xs text-muted-foreground">
                  Uses every enabled default time and notification channel in Settings.
                </p>
              )}
            </div>

            {reminderMode === 'custom' && (
              <div className="grid grid-cols-2 gap-4 pl-6">
                <div className="space-y-2">
                  <Label>Remind me</Label>
                  <Select value={String(reminderMinutesBefore)} onValueChange={(value) => setReminderMinutesBefore(Number(value))} disabled={readOnly}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="5">5 minutes before</SelectItem>
                      <SelectItem value="10">10 minutes before</SelectItem>
                      <SelectItem value="15">15 minutes before</SelectItem>
                      <SelectItem value="30">30 minutes before</SelectItem>
                      <SelectItem value="60">1 hour before</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Notification channel</Label>
                  <Select value={notificationChannel} onValueChange={(value: ReminderChannel) => setNotificationChannel(value)} disabled={readOnly}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {/* Undeliverable channels stay visible but unselectable.
                          Hiding them makes push and SMS look unbuilt; showing
                          them selectable queues reminders that never arrive. */}
                      {reminderChannelRegistry.all().map((channel) => {
                        const readiness = readinessFor(channel.id);
                        const usable = channel.id === 'in_app' || readiness?.deliverable === true;
                        return (
                          <SelectItem key={channel.id} value={channel.id} disabled={!usable}>
                            {channel.label}
                            {!usable && ' — set up in Settings'}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                  {notificationChannelHint && (
                    <p className="text-xs text-muted-foreground">{notificationChannelHint}</p>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label>Status</Label>
            <Select value={status} onValueChange={(value: EventStatus) => setStatus(value)} disabled={readOnly}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="scheduled">Scheduled</SelectItem>
                <SelectItem value="confirmed">Confirmed</SelectItem>
                <SelectItem value="tentative">Tentative</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Repeat className="h-4 w-4" />
                <Label>Recurring Event</Label>
              </div>
              <Switch checked={isRecurring} onCheckedChange={setIsRecurring} disabled={readOnly} />
            </div>

            {isRecurring && (
              <div className="space-y-4 pl-6">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Frequency</Label>
                    <Select value={recurrenceFrequency} onValueChange={(value: 'daily' | 'weekly' | 'monthly' | 'yearly') => setRecurrenceFrequency(value)} disabled={readOnly}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="daily">Daily</SelectItem>
                        <SelectItem value="weekly">Weekly</SelectItem>
                        <SelectItem value="monthly">Monthly</SelectItem>
                        <SelectItem value="yearly">Yearly</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Interval</Label>
                    <Input 
                      type="number"
                      min="1"
                      value={recurrenceInterval}
                      onChange={(e) => setRecurrenceInterval(parseInt(e.target.value) || 1)}
                      disabled={readOnly}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>End Date (Optional)</Label>
                  <Input 
                    type="date"
                    value={recurrenceEndDate}
                    onChange={(e) => setRecurrenceEndDate(e.target.value)}
                    disabled={readOnly}
                  />
                </div>
              </div>
            )}
          </div>

          </>
          )}

          <EventSaveFeedback error={saveError} saving={saving} onOverride={() => handleSubmit(true)} />
          <div className="flex flex-wrap justify-end gap-2">
            {!readOnly && mode === 'edit' && initialEvent?.id && onDelete && (
              <Button
                variant="destructive"
                onClick={async () => {
                  await onDelete(initialEvent.id)
                  onClose()
                }}
              >
                Delete Event
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>
              {readOnly ? 'Close' : 'Cancel'}
            </Button>
            {!readOnly && <Button disabled={saving} onClick={() => handleSubmit()}>{saving ? 'Saving…' : isDelegated ? 'Delegate Booking' : mode === 'edit' ? 'Save Changes' : 'Create Event'}</Button>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
