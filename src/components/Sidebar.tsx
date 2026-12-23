'use client';

import { CreditPill } from './credits/Credits'
import { ContractsNav } from './contracts/ContractsNav'
import { ScheduleReview, proposeSchedule, scheduleFormats } from '@/components/schedule/ScheduleReview';
import { useEffect, useMemo, useRef, useState } from 'react';
import { shortcutProps } from '@/lib/shortcuts/registry';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Calendar, Settings, Plus, Users, ListTodo, Clock3, MessageSquare, ChevronDown, ChevronUp, Upload, ImageIcon, Trash2, Mic, BookOpen, NotebookPen, Youtube, CircleHelp } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { isVideoSummariesEnabled } from '@/lib/videos/featureFlags';
import {
  SCHEDULE_IMPORTED_EVENT,
  WALKTHROUGH_REVEAL_EVENT,
  dispatchWalkthroughEvent,
} from '@/lib/onboarding/walkthrough/events';
import { PERSONAL_CALENDAR_ID } from '@/lib/sharedCalendars/destination';
import {
  describeDestinationRole,
  importDestinationOptions,
  isWritableRole,
  resolveDefaultDestinationId,
} from '@/lib/scheduleImport/destinationOptions';
import { describeImportReadiness } from '@/lib/scheduleImport/importReadiness';

interface SidebarProps {
  onNewEvent?: () => void;
  onNavigate?: () => void;
}

type Task = {
  id: string;
  title: string;
  notes?: string | null;
  due_at: string | null;
  priority: 'low' | 'medium' | 'high';
  status: 'inbox' | 'ready' | 'scheduled' | 'in_progress' | 'completed' | 'canceled';
  source?: string | null;
};

type ChatThreadItem = {
  session_id: string;
  title?: string | null;
  last_role: 'user' | 'assistant' | 'system';
  last_message: string;
  created_at: string;
  message_count: number;
};

type ScheduleUploadItem = {
  id: string;
  name: string;
  created_at: string;
  url: string;
};

type ScheduleCalendarOption = {
  id: string;
  name: string;
  role: 'personal' | 'owner' | 'editor' | 'viewer';
};

export function Sidebar({ onNewEvent, onNavigate }: SidebarProps) {
  const pathname = usePathname();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [creatingTask, setCreatingTask] = useState(false);
  const [taskInboxOpen, setTaskInboxOpen] = useState(true);
  const [chatHistoryOpen, setChatHistoryOpen] = useState(false);
  const [chatHistoryLoading, setChatHistoryLoading] = useState(false);
  const [chatHistory, setChatHistory] = useState<ChatThreadItem[]>([]);
  const scheduleHeading = useRef<HTMLButtonElement>(null);
  const [focusSchedule, setFocusSchedule] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleImages, setScheduleImages] = useState<ScheduleUploadItem[]>([]);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [uploadingSchedule, setUploadingSchedule] = useState(false);
  const [autoTerm, setAutoTerm] = useState(true);
  const [proposal, setProposal] = useState<Awaited<ReturnType<typeof proposeSchedule>>>();

  const [scheduleDurationWeeks, setScheduleDurationWeeks] = useState(12);
  const [scheduleStartDate, setScheduleStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [scheduleSourceTag, setScheduleSourceTag] = useState('school-work');
  const [scheduleFiles, setScheduleFiles] = useState<FileList | null>(null);
  const [scheduleNotice, setScheduleNotice] = useState<string | null>(null);
  const [scheduleCalendars, setScheduleCalendars] = useState<ScheduleCalendarOption[]>([
    { id: PERSONAL_CALENDAR_ID, name: 'Personal', role: 'personal' },
  ]);
  const [scheduleCalendarsLoading, setScheduleCalendarsLoading] = useState(false);
  const [scheduleCalendarsError, setScheduleCalendarsError] = useState<string | null>(null);
  const [scheduleTargetCalendarId, setScheduleTargetCalendarId] = useState('');
  // Every calendar that can receive an import, view-only ones included so they
  // can be shown disabled. Not filtered by the eye toggles: those are display
  // state, and running the destination picker through them is what hid Personal
  // from anyone who had toggled it off, leaving the upload button permanently
  // grey with no way to un-grey it.
  useEffect(() => {
    if (!scheduleOpen || !focusSchedule) return;
    const frame = requestAnimationFrame(() => {
      scheduleHeading.current?.focus({ preventScroll: true });
      scheduleHeading.current?.scrollIntoView({ block: 'start', inline: 'nearest' });
      setFocusSchedule(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [scheduleOpen, focusSchedule]);

  // The intro walks through these collapsible sections, so it has to be able to open them.
  useEffect(() => {
    const reveal = (event: Event) => {
      const panel = (event as CustomEvent<{ panel?: string }>).detail?.panel;
      if (panel === 'schedule-uploads') {
        setScheduleOpen(true);
        setFocusSchedule(true);
      }
      if (panel === 'chat-history') setChatHistoryOpen(true);
    };
    window.addEventListener(WALKTHROUGH_REVEAL_EVENT, reveal);
    return () => window.removeEventListener(WALKTHROUGH_REVEAL_EVENT, reveal);
  }, []);

  const scheduleDestinationOptions = useMemo(
    () => importDestinationOptions(scheduleCalendars),
    [scheduleCalendars],
  );
  const scheduleImportReadiness = useMemo(
    () => describeImportReadiness({
      uploading: uploadingSchedule,
      calendarsLoading: scheduleCalendarsLoading,
      destinations: scheduleDestinationOptions,
      selectedDestinationId: scheduleTargetCalendarId,
      fileCount: scheduleFiles?.length ?? 0,
    }),
    [uploadingSchedule, scheduleCalendarsLoading, scheduleDestinationOptions, scheduleTargetCalendarId, scheduleFiles],
  );

  const navItems = [
    {
      label: 'New Event',
      shortcut: 'newEvent' as const,
      icon: Plus,
      onClick: onNewEvent,
      variant: 'default' as const,
    },
    {
      label: 'Calendar',
      shortcut: 'goCalendar' as const,
      icon: Calendar,
      href: '/dashboard',
    },
    {
      label: 'Notes',
      icon: NotebookPen,
      href: '/notes',
    },
    // Hidden while YouTube summaries cannot complete — see
    // lib/videos/featureFlags.ts. The route and pipeline are untouched; this is
    // only about not offering a door that always leads to a failure.
    ...(isVideoSummariesEnabled() ? [{
      label: 'Videos',
      shortcut: 'goVideos' as const,
      icon: Youtube,
      href: '/videos',
    }] : []),
    {
      label: 'Meetings',
      shortcut: 'goMeetings' as const,
      icon: Mic,
      href: '/meetings',
    },
    {
      label: 'Contacts',
      shortcut: 'goContacts' as const,
      icon: Users,
      href: '/contacts',
    },
    {
      label: 'Settings',
      shortcut: 'goSettings' as const,
      icon: Settings,
      href: '/settings',
    },
    {
      label: 'Help',
      icon: CircleHelp,
      href: '/help',
    },
  ];

  const loadTasks = async () => {
    setLoadingTasks(true);
    try {
      const dueCutoff = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
      const res = await fetch(`/api/tasks?status=inbox,ready,scheduled,in_progress&limit=30&due_before=${encodeURIComponent(dueCutoff)}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to load tasks');
      const data = await res.json();
      setTasks(data.tasks ?? []);
    } catch {
      setTasks([]);
    } finally {
      setLoadingTasks(false);
    }
  };

  useEffect(() => {
    void loadTasks();
  }, []);

  // Keep the destination pointed at something writable. This used to only ever
  // clear the selection, and nothing anywhere set one, so the panel opened with
  // no destination and stayed that way until the user found the dropdown
  // themselves. It now falls closed to Personal, which is also what ACX-004
  // requires of an ambiguous write target.
  useEffect(() => {
    setScheduleTargetCalendarId((current) => (
      resolveDefaultDestinationId(scheduleDestinationOptions, current)
    ));
  }, [scheduleDestinationOptions]);

  const loadChatHistory = async () => {
    setChatHistoryLoading(true);
    try {
      const res = await fetch('/api/assistant/history?view=threads&limit=30', { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to load chat history');
      const data = await res.json();
      setChatHistory((data.threads ?? []) as ChatThreadItem[]);
    } catch {
      setChatHistory([]);
    } finally {
      setChatHistoryLoading(false);
    }
  };

  // AST-032: deleting a chat removes its messages on the server; the chat pane
  // starts a new conversation when the open one is gone.
  const [confirmClearChats, setConfirmClearChats] = useState(false);
  const deleteChatThread = async (sessionId: string | null) => {
    const query = sessionId ? `session_id=${encodeURIComponent(sessionId)}` : 'all=true';
    const res = await fetch(`/api/assistant/history?${query}`, { method: 'DELETE', credentials: 'include' }).catch(() => null);
    if (!res?.ok) return;
    setChatHistory((current) => (sessionId ? current.filter((thread) => thread.session_id !== sessionId) : []));
    setConfirmClearChats(false);
    window.dispatchEvent(new CustomEvent('assistantThreadDeleted', { detail: { sessionId } }));
  };

  useEffect(() => {
    if (chatHistoryOpen && chatHistory.length === 0 && !chatHistoryLoading) {
      void loadChatHistory();
    }
  }, [chatHistoryOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadScheduleImages = async () => {
    setScheduleLoading(true);
    try {
      const res = await fetch('/api/schedules/upload', { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to load uploaded schedule images');
      const data = await res.json();
      setScheduleImages((data.images ?? []) as ScheduleUploadItem[]);
    } catch {
      setScheduleImages([]);
    } finally {
      setScheduleLoading(false);
    }
  };

  const loadScheduleCalendars = async () => {
    setScheduleCalendarsLoading(true);
    setScheduleCalendarsError(null);
    try {
      const res = await fetch('/api/calendars', { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Failed to load calendars');

      const shared = ((data.calendars ?? []) as Array<Record<string, unknown>>)
        .filter((calendar) => (
          typeof calendar.id === 'string'
          && typeof calendar.name === 'string'
          && ['owner', 'editor', 'viewer'].includes(String(calendar.role))
        ))
        .map((calendar) => ({
          id: calendar.id as string,
          name: calendar.name as string,
          role: calendar.role as 'owner' | 'editor' | 'viewer',
        }));

      setScheduleCalendars([
        { id: PERSONAL_CALENDAR_ID, name: 'Personal', role: 'personal' },
        ...shared,
      ]);
    } catch (error) {
      setScheduleCalendarsError(error instanceof Error ? error.message : 'Failed to load calendars');
      // Shared calendars are unknown, but Personal always exists and is always
      // writable, so an import is still possible. The effect above re-resolves
      // the destination onto it; clearing the selection here would fight that.
      setScheduleCalendars([{ id: PERSONAL_CALENDAR_ID, name: 'Personal', role: 'personal' }]);
    } finally {
      setScheduleCalendarsLoading(false);
    }
  };

  useEffect(() => {
    if (scheduleOpen && scheduleImages.length === 0 && !scheduleLoading) {
      void loadScheduleImages();
    }
    if (scheduleOpen && scheduleCalendars.length === 1 && !scheduleCalendarsLoading) {
      void loadScheduleCalendars();
    }
  }, [scheduleOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const createTask = async (): Promise<Task | null> => {
    const title = newTaskTitle.trim();
    if (!title) return null;
    setCreatingTask(true);
    try {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ title, priority: 'medium', status: 'inbox' }),
      });
      if (!res.ok) throw new Error('Failed to create task');
      const data = await res.json();
      setNewTaskTitle('');
      await loadTasks();
      return (data.task ?? null) as Task | null;
    } finally {
      setCreatingTask(false);
    }
  };

  const completeTask = async (taskId: string) => {
    await fetch(`/api/tasks/${taskId}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ idempotency_key: crypto.randomUUID() }),
    });
    await loadTasks();
  };

  const scheduleQuickBlock = async (taskId: string) => {
    const now = new Date();
    now.setMinutes(now.getMinutes() + 30 - (now.getMinutes() % 30), 0, 0);
    const end = new Date(now.getTime() + 30 * 60 * 1000);

    await fetch(`/api/tasks/${taskId}/schedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        start_time: now.toISOString(),
        end_time: end.toISOString(),
        tentative: true,
        idempotency_key: crypto.randomUUID(),
      }),
    });
    await loadTasks();
    window.dispatchEvent(new CustomEvent('refreshCalendarEvents'));
  };

  const uploadScheduleImages = async () => {
    if (!scheduleFiles || scheduleFiles.length === 0 || !scheduleTargetCalendarId) return;
    setUploadingSchedule(true);
    setScheduleNotice(null);
    try {
      if (autoTerm) {
        setProposal(await proposeSchedule(Array.from(scheduleFiles), scheduleTargetCalendarId, scheduleSourceTag));
        return;
      }
      const form = new FormData();
      Array.from(scheduleFiles).forEach((file) => form.append('images', file));
      form.append('duration_weeks', String(scheduleDurationWeeks));
      form.append('start_date', scheduleStartDate);
      form.append('source_tag', scheduleSourceTag);
      form.append('target_calendar_id', scheduleTargetCalendarId);

      const res = await fetch('/api/schedules/upload', {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Upload failed');
      const imported = Number(data.imported ?? 0);
      const warnings = Array.isArray(data.warnings) ? data.warnings : [];
      const destinationName = typeof data.target_calendar?.name === 'string'
        ? data.target_calendar.name
        : scheduleDestinationOptions.find((calendar) => calendar.id === scheduleTargetCalendarId)?.name ?? 'selected calendar';
      if (warnings.length > 0) {
        setScheduleNotice(`Imported ${imported} events to ${destinationName}. Warnings: ${warnings.join(' | ')}`);
      } else {
        setScheduleNotice(`Imported ${imported} recurring events to ${destinationName}.`);
      }
      setScheduleFiles(null);
      await loadScheduleImages();
      window.dispatchEvent(new CustomEvent('refreshCalendarEvents'));
      dispatchWalkthroughEvent(SCHEDULE_IMPORTED_EVENT, { imported });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Schedule upload failed.';
      setScheduleNotice(message);
    } finally {
      setUploadingSchedule(false);
    }
  };

  const deleteScheduleUpload = async (fileId: string) => {
    try {
      const res = await fetch(`/api/schedules/upload?id=${encodeURIComponent(fileId)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Failed to delete schedule upload');
      setScheduleNotice(`Removed schedule and deleted ${data.removed_events ?? 0} imported events.`);
      await loadScheduleImages();
      window.dispatchEvent(new CustomEvent('refreshCalendarEvents'));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to delete schedule upload';
      setScheduleNotice(message);
    }
  };

  const priorityClass = (priority: Task['priority']) => {
    if (priority === 'high') return 'bg-red-100 text-red-800 border-red-200';
    if (priority === 'low') return 'bg-slate-100 text-slate-700 border-slate-200';
    return 'bg-amber-100 text-amber-800 border-amber-200';
  };

  const urgencyBadge = (due_at: string | null) => {
    if (!due_at) return null;
    const daysUntil = (new Date(due_at).getTime() - Date.now()) / 86400000;
    if (daysUntil < 0) return { label: 'overdue', className: 'bg-red-600 text-white border-red-700' };
    if (daysUntil <= 7) return { label: 'urgent', className: 'bg-red-100 text-red-800 border-red-200' };
    if (daysUntil <= 14) return { label: 'soon', className: 'bg-amber-100 text-amber-800 border-amber-200' };
    return null;
  };

  const sortedTasks = [...tasks].sort((a, b) => {
    const now = Date.now();
    const aDays = a.due_at ? (new Date(a.due_at).getTime() - now) / 86400000 : Infinity;
    const bDays = b.due_at ? (new Date(b.due_at).getTime() - now) / 86400000 : Infinity;
    if (Math.abs(aDays - bDays) > 1) return aDays - bDays;
    const pw: Record<string, number> = { high: 0, medium: 1, low: 2 };
    return (pw[a.priority] ?? 1) - (pw[b.priority] ?? 1);
  });

  const [studyPlanState, setStudyPlanState] = useState<Record<string, { loading: boolean; message?: string; error?: boolean }>>({});

  const suggestStudyBlocks = async (taskId: string) => {
    setStudyPlanState((prev) => ({ ...prev, [taskId]: { loading: true } }));
    try {
      const res = await fetch(`/api/tasks/${taskId}/study-plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ force: false }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed to suggest study blocks');
      if (data.skipped) {
        const reason = data.reason === 'already_scheduled' ? 'Study blocks already exist' : data.reason === 'missing_due_date' ? 'No due date set' : 'Skipped';
        setStudyPlanState((prev) => ({ ...prev, [taskId]: { loading: false, message: reason } }));
      } else {
        setStudyPlanState((prev) => ({ ...prev, [taskId]: { loading: false, message: `Created ${data.blocks_created} study block${data.blocks_created === 1 ? '' : 's'}` } }));
        window.dispatchEvent(new CustomEvent('refreshCalendarEvents'));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to suggest study blocks';
      setStudyPlanState((prev) => ({ ...prev, [taskId]: { loading: false, message, error: true } }));
    }
  };

  return (
    <div className="w-[260px] shrink-0 h-full overflow-y-auto border-r flex flex-col p-2 gap-3">
      <div className="flex flex-col gap-1" data-tour="sidebar-nav">
        {navItems.map((item) => {
          const isActive = item.href
            ? pathname === item.href || pathname.startsWith(`${item.href}/`)
            : false;

          if (item.onClick) {
            return (
              <Button
                key={item.label}
                onClick={() => {
                  item.onClick?.();
                  onNavigate?.();
                }}
                variant={item.variant}
                className="w-full justify-start gap-2"
                data-tour={item.label === 'New Event' ? 'new-event' : undefined}
                {...('shortcut' in item && item.shortcut ? shortcutProps(item.shortcut) : {})}
              >
                <item.icon className="h-4 w-4" />
                {item.label}
              </Button>
            );
          }

          return (
            <Link key={item.label} href={item.href!} className="w-full" onClick={onNavigate}>
              <Button
                variant={isActive ? 'secondary' : 'ghost'}
                className="w-full justify-start gap-2"
                data-tour={item.label === 'Settings' ? 'settings-link' : item.label === 'Notes' ? 'notes-link' : undefined}
                {...('shortcut' in item && item.shortcut ? shortcutProps(item.shortcut) : {})}
              >
                <item.icon className="h-4 w-4" />
                {item.label}
              </Button>
            </Link>
          );
        })}
        <CreditPill onNavigate={onNavigate} />
      </div>

      <div className="border rounded-md p-2 flex flex-col gap-2 shrink-0" data-tour="task-inbox">
        <div className="flex items-center justify-between">
          <button
            type="button"
            className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground"
            onClick={() => setTaskInboxOpen((v) => !v)}
          >
            <ListTodo className="h-3.5 w-3.5" />
            Task Inbox
            {taskInboxOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            className="text-xs text-muted-foreground hover:text-foreground"
            onClick={() => void loadTasks()}
          >
            Refresh
          </button>
        </div>
        {taskInboxOpen && <><div className="flex gap-1">
          <Input
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            placeholder="New task..."
            className="h-8 text-xs"
            onKeyDown={(e) => {
              if (e.key === 'Enter') void createTask();
            }}
          />
          <Button size="sm" variant="outline" className="h-8 px-2 text-[11px]" onClick={() => void createTask()} disabled={creatingTask}>
            Add Manual
          </Button>
        </div>

        <div className="max-h-56 overflow-auto space-y-1 pr-1">
          {loadingTasks && <p className="text-xs text-muted-foreground">Loading tasks...</p>}
          {!loadingTasks && tasks.length === 0 && (
            <p className="text-xs text-muted-foreground">No active tasks.</p>
          )}
          {sortedTasks.map((task) => {
            const ub = urgencyBadge(task.due_at);
            const sp = studyPlanState[task.id];
            return (
            <div key={task.id} className="rounded border p-2">
              <div className="flex items-start gap-2">
                <Checkbox
                  checked={task.status === 'completed'}
                  onCheckedChange={() => void completeTask(task.id)}
                  className="mt-0.5"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium truncate">{task.title}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className={cn('text-[10px] px-1 py-0 h-4', priorityClass(task.priority))}>
                      {task.priority}
                    </Badge>
                    {ub && (
                      <Badge variant="outline" className={cn('text-[10px] px-1 py-0 h-4', ub.className)}>
                        {ub.label}
                      </Badge>
                    )}
                    {task.due_at && (
                      <span className="text-[10px] text-muted-foreground">
                        due {new Date(task.due_at).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              {task.due_at ? (
                <div className="mt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 text-[10px] px-2 w-full justify-center gap-1"
                    onClick={() => void suggestStudyBlocks(task.id)}
                    disabled={sp?.loading}
                  >
                    <BookOpen className="h-3 w-3" />
                    {sp?.loading ? 'Planning...' : 'Suggest Blocks'}
                  </Button>
                  {sp?.message && (
                    <div className={cn(
                      'mt-1 rounded px-1.5 py-1 text-[10px] leading-snug',
                      sp.error
                        ? 'bg-red-50 text-red-700 border border-red-200'
                        : 'bg-green-50 text-green-700 border border-green-200'
                    )}>
                      {sp.message}
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 text-[10px] px-2 w-full justify-center gap-1"
                    onClick={() => void scheduleQuickBlock(task.id)}
                  >
                    <Clock3 className="h-3 w-3" />
                    Tentative 30m block
                  </Button>
                </div>
              )}
            </div>
            );
          })}
        </div>
        </>}
      </div>

      {/* Email tasks moved to Settings → Integrations → Inbox (beta): every task
          needs inbox read access, which is limited to the beta (MAIL-016). */}

      <div className="border rounded-md p-2 flex flex-col gap-2 shrink-0" data-tour="schedule-upload">
        <button
          type="button"
          className="flex items-center justify-between w-full text-xs font-semibold uppercase tracking-wide text-muted-foreground"
          ref={scheduleHeading}
          aria-expanded={scheduleOpen}
          onClick={() => setScheduleOpen((v) => !v)}
        >
          <span className="flex items-center gap-1.5">
            <Upload className="h-3.5 w-3.5" />
            Schedule Uploads
          </span>
          {scheduleOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        {scheduleOpen && proposal && (
          <ScheduleReview proposal={proposal} onCancel={() => { setProposal(undefined); setScheduleFiles(null); }} />
        )}
        {scheduleOpen && !proposal && (
          <div className="space-y-2">
            <div className="space-y-1" data-tour="schedule-destination">
              <label className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Destination calendar
              </label>
              <Select value={scheduleTargetCalendarId} onValueChange={setScheduleTargetCalendarId}>
                <SelectTrigger className="h-8 text-xs" aria-label="Schedule destination calendar">
                  <SelectValue placeholder={scheduleCalendarsLoading ? 'Loading calendars…' : 'Choose a calendar'} />
                </SelectTrigger>
                <SelectContent>
                  {scheduleDestinationOptions.map((calendar) => (
                    <SelectItem
                      key={calendar.id}
                      value={calendar.id}
                      disabled={!isWritableRole(calendar.role)}
                    >
                      {calendar.name}
                      {describeDestinationRole(calendar.role)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] leading-snug text-muted-foreground">
                Every calendar you can write to appears here, whether or not it is currently
                shown on the grid. The one you select receives the import; events never fan out
                to the others.
              </p>
              {scheduleCalendarsError && (
                <p className="text-[10px] leading-snug text-red-600">{scheduleCalendarsError}</p>
              )}
            </div>

            <label className="flex cursor-pointer items-center gap-2 py-1 text-xs font-medium">
              <Checkbox checked={autoTerm} disabled={uploadingSchedule} onCheckedChange={checked => {
                setAutoTerm(checked === true);
                setScheduleFiles(null);
                setScheduleNotice(null);
              }} />
              Auto-detect term dates
            </label>
            {!autoTerm && (
            <div className="grid grid-cols-2 gap-1" data-tour="schedule-range">
              <Input
                type="number"
                min={1}
                max={52}
                value={scheduleDurationWeeks}
                onChange={(e) => setScheduleDurationWeeks(Math.max(1, Math.min(52, Number(e.target.value) || 1)))}
                className="h-8 text-xs"
                placeholder="Weeks"
              />
              <Input
                type="date"
                value={scheduleStartDate}
                onChange={(e) => setScheduleStartDate(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
            )}

            <Input
              value={scheduleSourceTag}
              onChange={(e) => setScheduleSourceTag(e.target.value)}
              className="h-8 text-xs"
              placeholder="Tag (school/work)"
              data-tour="schedule-tag"
            />

            <Input
              type="file"
              key={String(autoTerm)}
              accept={autoTerm ? scheduleFormats : 'image/png,image/jpeg,image/webp,application/pdf'}
              multiple
              className="h-8 text-xs file:mr-2 file:text-xs"
              data-tour="schedule-file"
              onChange={(e) => setScheduleFiles(e.target.files)}
            />

            <Button
              size="sm"
              className="h-8 text-xs w-full"
              data-tour="schedule-submit"
              disabled={!scheduleImportReadiness.ready}
              onClick={() => void uploadScheduleImages()}
            >
              <Upload className="h-3.5 w-3.5 mr-1" />
              {uploadingSchedule ? 'Uploading + Parsing...' : autoTerm ? 'Review schedule' : 'Upload Files + Import Recurring'}
            </Button>

            {/* A disabled button used to be the whole explanation. */}
            {!scheduleImportReadiness.ready && !uploadingSchedule && (
              <p className="text-[10px] leading-snug text-muted-foreground" role="status">
                {scheduleImportReadiness.message}
              </p>
            )}

            {scheduleNotice && (
              <p className="text-[10px] text-muted-foreground leading-snug">{scheduleNotice}</p>
            )}

            <div className="flex items-center justify-between pt-1">
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Saved Files</span>
              <button
                type="button"
                className="text-[10px] text-muted-foreground hover:text-foreground"
                onClick={() => void loadScheduleImages()}
              >
                Refresh
              </button>
            </div>

            <div className="max-h-44 overflow-auto space-y-1 pr-1">
              {scheduleLoading && <p className="text-xs text-muted-foreground">Loading uploads...</p>}
              {!scheduleLoading && scheduleImages.length === 0 && (
                <p className="text-xs text-muted-foreground">No uploaded schedule files.</p>
              )}
              {!scheduleLoading && scheduleImages.map((img) => (
                <div key={img.id} className="rounded border p-2 space-y-1">
                  <a
                    href={img.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-2 hover:bg-muted/40 rounded px-1 py-0.5"
                  >
                    <span className="min-w-0 flex items-center gap-1.5">
                      <ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="text-xs truncate">{img.name}</span>
                    </span>
                    <span className="text-[10px] text-muted-foreground shrink-0">
                      {new Date(img.created_at).toLocaleDateString()}
                    </span>
                  </a>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 w-full text-[10px] justify-center gap-1"
                    onClick={() => void deleteScheduleUpload(img.id)}
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete schedule + calendar events
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="border rounded-md p-2 flex flex-col gap-2 shrink-0" data-tour="chat-history">
        <button
          type="button"
          className="flex items-center justify-between w-full text-xs font-semibold uppercase tracking-wide text-muted-foreground"
          onClick={() => setChatHistoryOpen((v) => !v)}
        >
          <span className="flex items-center gap-1.5">
            <MessageSquare className="h-3.5 w-3.5" />
            Chat History
          </span>
          {chatHistoryOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        {chatHistoryOpen && (
          <div className="max-h-56 overflow-auto space-y-1 pr-1">
            <div className="flex justify-between gap-2 pb-1">
              <span className="text-[10px] text-muted-foreground">Kept until deleted</span>
              <span className="flex gap-2">
                {chatHistory.length > 0 && (
                  <button
                    type="button"
                    className={`text-[10px] ${confirmClearChats ? 'text-destructive font-semibold' : 'text-muted-foreground hover:text-foreground'}`}
                    onClick={() => (confirmClearChats ? void deleteChatThread(null) : setConfirmClearChats(true))}
                  >
                    {confirmClearChats ? 'Click again to delete all' : 'Clear all'}
                  </button>
                )}
                <button
                  type="button"
                  className="text-[10px] text-muted-foreground hover:text-foreground"
                  onClick={() => void loadChatHistory()}
                >
                  Refresh
                </button>
              </span>
            </div>
            {chatHistoryLoading && (
              <p className="text-xs text-muted-foreground">Loading chat history...</p>
            )}
            {!chatHistoryLoading && chatHistory.length === 0 && (
              <p className="text-xs text-muted-foreground">No chat history yet.</p>
            )}
            {!chatHistoryLoading && chatHistory.map((thread) => (
              <div key={thread.session_id} className="flex items-start gap-1">
              <button
                type="button"
                className="rounded border p-2 space-y-1 text-left w-full min-w-0 hover:bg-muted/40 transition-colors"
                onClick={() => {
                  try {
                    window.localStorage.setItem('scholarcal.assistant.session_id', thread.session_id);
                  } catch {
                    // ignore storage failures
                  }
                  window.dispatchEvent(new CustomEvent('assistantThreadSelected', { detail: { sessionId: thread.session_id } }));
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    {thread.last_role} · {thread.message_count} msgs
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {new Date(thread.created_at).toLocaleDateString()}
                  </span>
                </div>
                {thread.title && <p className="text-xs font-medium truncate">{thread.title}</p>}
                <p className="text-xs max-h-12 overflow-hidden">{thread.last_message}</p>
              </button>
              <button
                type="button"
                aria-label="Delete chat"
                title="Delete chat"
                className="p-1 text-muted-foreground hover:text-destructive shrink-0"
                onClick={() => void deleteChatThread(thread.session_id)}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <ContractsNav />

      <div className="mt-auto pt-3 pb-2 px-1 text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 text-[10px] font-medium text-amber-700 dark:text-amber-300">
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-amber-500" />
          </span>
          ScholarCal™ v1 — Early Beta
        </span>
      </div>
    </div>
  );
} 
