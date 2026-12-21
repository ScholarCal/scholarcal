import { alwaysAvailable, type WalkthroughStep } from './WalkthroughStep'
import {
  ASSISTANT_MESSAGE_SENT_EVENT,
  ASSISTANT_PREFILL_EVENT,
  FIRST_REQUEST_EXAMPLE,
  SCHEDULE_IMPORTED_EVENT,
} from './events'
import { formatKeys, type ShortcutId } from '@/lib/shortcuts/registry'

/**
 * A shortcut as the popover shows it, read from the registry so the intro can
 * never name a key that does nothing. It once told people M/W/D switched views
 * when the keys were 1/2/3.
 */
function kbd(id: ShortcutId): string {
  return formatKeys(id).split(' or ').map((key) => `<kbd>${key}</kbd>`).join(' or ')
}

/**
 * The first-run intro: four screens, in order of importance (ONB-008).
 *
 * Someone who leaves after these already has what makes ScholarCal useful at
 * all: a name to be greeted by, their schedule in, reminders on, and one
 * request sent to the agent. Every feature spotlight that used to follow lives
 * in FEATURE_TOUR_STEPS instead, started from the Getting started checklist.
 *
 * The ids are the old steps' ids where a screen took over that step's job, so
 * bookmarks stored by the old 18-step intro resume on the same screen.
 */
export const WALKTHROUGH_STEPS: WalkthroughStep[] = [
  // Name, plus an optional birthday (sharing on). Replaces the name and birthday steps.
  { id: 'agent-greeting', kind: 'screen', label: 'Hi, I\'m your agent', isAvailable: alwaysAvailable },
  // Google, Outlook and Canvas on one card, or upload a photo/PDF instead.
  {
    id: 'connect-calendars',
    kind: 'screen',
    label: 'Bring your schedule in',
    isAvailable: alwaysAvailable,
  },
  {
    id: 'notifications',
    kind: 'screen',
    label: 'Turn on reminders',
    // Without the Notifications API there is nothing to ask for. The app shell
    // will get its own native prompt.
    isAvailable: (env) => env.notificationsSupported && !env.isNative,
  },
  {
    id: 'first-assistant-request',
    kind: 'spotlight',
    label: 'Try your agent',
    route: '/dashboard',
    isAvailable: alwaysAvailable,
    completesOn: ASSISTANT_MESSAGE_SENT_EVENT,
    onStart: { event: ASSISTANT_PREFILL_EVENT, detail: { message: FIRST_REQUEST_EXAMPLE } },
    anchors: [
      {
        anchor: 'ai-chat',
        container: 'assistant',
        title: 'Try your agent',
        description: 'Type what you need in plain words. We have put an example in the box. Send it, or write your own.',
        side: 'left',
      },
    ],
  },
]

/**
 * The feature tour: the spotlights that used to make up most of the intro,
 * now a separate tour started from Settings → General → Getting started
 * ("Take the feature tour"). It can be run any number of times and records
 * nothing, so it never affects whether the intro is due.
 */
export const FEATURE_TOUR_STEPS: WalkthroughStep[] = [
  {
    id: 'calendar-views',
    kind: 'spotlight',
    label: 'Views and shared calendars',
    route: '/dashboard',
    isAvailable: alwaysAvailable,
    anchors: [
      {
        anchor: 'calendar-views',
        title: 'Month, week, day',
        description: `Switch how much you see at once. Press ${kbd('viewMonth')}, ${kbd('viewWeek')}, or ${kbd('viewDay')}. Press ${kbd('showHelp')} anytime for every shortcut.`,
        side: 'bottom',
      },
      {
        anchor: 'events-sidebar',
        title: 'Show or hide the events sidebar',
        description: `The panel on the right lists the events for the day you pick. Hide it to give the calendar more room, or show it again with this button or ${kbd('toggleEventsPanel')}.`,
        side: 'bottom',
      },
      {
        anchor: 'shared-calendars',
        container: 'sidebar',
        title: 'Shared calendars',
        description: `Every calendar you own or share lives here. <b>New calendar</b> creates one you can invite a roommate, family, or study group to, so you all keep one schedule. Press ${kbd('toggleSidebar')} to show or hide this left sidebar.`,
        side: 'right',
      },
    ],
  },
  {
    id: 'meetings',
    kind: 'spotlight',
    label: 'Meetings',
    route: '/meetings',
    isAvailable: alwaysAvailable,
    anchors: [
      {
        anchor: 'meetings-record',
        title: 'Record a meeting or lecture',
        description: 'Press <b>Start recording</b>. ScholarCal transcribes as you go, then writes up the notes and action items. Recording keeps going if you switch pages.',
        side: 'bottom',
      },
    ],
  },
  {
    id: 'videos',
    kind: 'spotlight',
    label: 'Video summaries',
    route: '/videos',
    // Behind the same flag as the Videos navigation entry.
    isAvailable: (env) => env.videoSummaries === true,
    anchors: [
      {
        anchor: 'videos-summarize',
        title: 'Summarize a video',
        description: `Paste a YouTube link, like a recorded lecture or a talk, and get a transcript and summary. Works for a whole playlist too. Press ${kbd('goVideos')} to jump here.`,
        side: 'bottom',
      },
    ],
  },
  {
    id: 'contacts',
    kind: 'spotlight',
    label: 'Contacts',
    route: '/contacts',
    isAvailable: alwaysAvailable,
    anchors: [
      {
        anchor: 'contacts-add',
        title: 'Add a contact',
        description: 'Add someone with their email. The assistant can then schedule with them, invite them, or draft emails to them when you say their name.',
        side: 'bottom',
      },
    ],
  },
  {
    id: 'task-inbox',
    kind: 'spotlight',
    label: 'Task inbox',
    route: '/dashboard',
    isAvailable: alwaysAvailable,
    anchors: [
      {
        anchor: 'task-inbox',
        container: 'sidebar',
        title: 'Task inbox',
        description: 'Tasks and recurring jobs land here, sorted by urgency. Ask the assistant for something like "every Monday, remind me to submit my timesheet" and it shows up here.',
        side: 'right',
      },
    ],
  },
  {
    id: 'email-tasks',
    kind: 'spotlight',
    label: 'Email tasks',
    route: '/dashboard',
    // Inbox-dependent, so inbox-beta users only (SEC-009).
    isAvailable: (env) => env.inboxBeta === true,
    anchors: [
      {
        anchor: 'email-tasks',
        container: 'sidebar',
        title: 'Email tasks',
        description: 'One click to clear junk and promotions, archive mail you have read, or mark everything as read. It needs a connected Google account, and deleting always asks you first.',
        side: 'right',
      },
    ],
  },
  {
    id: 'chat-history',
    kind: 'spotlight',
    label: 'Chat history',
    route: '/dashboard',
    isAvailable: alwaysAvailable,
    anchors: [
      {
        anchor: 'chat-history',
        container: 'chat-history',
        title: 'Chat history',
        description: 'Every conversation with your agent is saved here. Open one to pick up where you left off.',
        side: 'right',
      },
    ],
  },
  {
    id: 'notes-whiteboard',
    kind: 'spotlight',
    label: 'Notes and whiteboard',
    route: '/notes',
    isAvailable: alwaysAvailable,
    anchors: [
      {
        anchor: 'notes-list',
        title: 'Notes',
        description: 'Your notes live here, including the ones written from meeting recordings. Start a new one with <b>New note</b>.',
        side: 'right',
      },
      {
        anchor: 'notes-draw',
        title: 'Whiteboard',
        description: 'Open a note and switch to <b>Draw</b> to sketch beside it, or to write on a PDF.',
        side: 'bottom',
      },
    ],
  },
  {
    id: 'settings-overview',
    kind: 'spotlight',
    label: 'Settings',
    route: '/settings',
    isAvailable: alwaysAvailable,
    // A quick pass, one line per tab: enough to know where things live, not a setup session.
    anchors: [
      {
        anchor: 'settings-general',
        title: 'General',
        description: 'Time zone, week start, and whether the calendar scrolls up and down or side to side.',
        side: 'bottom',
      },
      {
        anchor: 'settings-integrations',
        title: 'Integrations',
        description: `Google, Outlook, Canvas, CalDAV, Calendly, and Zoom, so meeting links are added for you. Press ${kbd('goSettings')} to open Settings anytime.`,
        side: 'bottom',
      },
      {
        anchor: 'settings-connectors',
        title: 'Connectors',
        description: 'Let your agent work in other apps like Google Drive, Notion, and Slack. It checks with you before it acts.',
        side: 'bottom',
      },
      {
        anchor: 'settings-notifications',
        title: 'Notifications',
        description: 'Choose how you get reminders (in the app, email, push, or text) and your default reminder times.',
        side: 'bottom',
      },
      {
        anchor: 'settings-rules',
        title: 'AI Rules',
        description: 'Standing instructions for your agent, like "never schedule before 9am".',
        side: 'bottom',
      },
      {
        anchor: 'settings-agents',
        title: 'Agents',
        description: 'Pair your agent with someone else\'s so the two can find a meeting time for you.',
        side: 'bottom',
      },
      {
        anchor: 'settings-account',
        title: 'Account',
        description: 'Your profile, language, theme, and security.',
        side: 'bottom',
      },
      {
        anchor: 'settings-billing',
        title: 'Billing',
        description: 'Your plan, and how much of this week\'s usage you have left.',
        side: 'bottom',
      },
    ],
  },
]

/**
 * Old intro step ids → where a bookmark stored on them resumes.
 *
 * A string is the new screen that took over that step's job. `null` means the
 * person had already passed the four things the new intro covers, so the
 * intro counts as finished and the rest is left to the checklist and the
 * feature tour. Ids that are still in WALKTHROUGH_STEPS map to themselves and
 * are not listed.
 */
export const LEGACY_STEP_MAP: Readonly<Record<string, string | null>> = {
  birthday: 'agent-greeting',
  'upload-schedule': 'connect-calendars',
  'connect-canvas': 'connect-calendars',
  'calendar-views': null,
  'feed-url': null,
  meetings: null,
  videos: null,
  contacts: null,
  'task-inbox': null,
  'email-tasks': null,
  'chat-history': null,
  'notes-whiteboard': null,
  'settings-overview': null,
  'invite-friends': null,
}

export type WalkthroughStepId = (typeof WALKTHROUGH_STEPS)[number]['id']
