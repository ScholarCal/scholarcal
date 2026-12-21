import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
  buildWeekModel,
  runAssignmentQuickAction,
  selectCalendarAnchor,
  startOfWeek,
  toLocalDateKey,
} = require('./calendar-model.js');

describe('Canvas calendar embed model', () => {
  it('formats dates using the local calendar day', () => {
    expect(toLocalDateKey(new Date(2026, 6, 14, 9, 30))).toBe('2026-07-14');
    expect(toLocalDateKey('not-a-date')).toBeNull();
  });

  it('starts a week on Sunday by default', () => {
    const result = startOfWeek(new Date(2026, 6, 14, 9, 30));
    expect(toLocalDateKey(result)).toBe('2026-07-12');
    expect(result.getHours()).toBe(0);
  });

  it('anchors to today when today is visible and to the displayed month otherwise', () => {
    const keys = ['2026-06-28', '2026-07-01', '2026-07-14', '2026-08-01'];

    expect(toLocalDateKey(selectCalendarAnchor(keys, new Date(2026, 6, 14), '2026-07')))
      .toBe('2026-07-14');
    expect(toLocalDateKey(selectCalendarAnchor(keys, new Date(2026, 8, 2), '2026-07')))
      .toBe('2026-07-01');
  });

  it('groups and sorts non-Canvas events into the embedded week', () => {
    const events = [
      { id: 'late', title: 'Later', provider: 'local', start_time: '2026-07-14T15:00:00' },
      { id: 'canvas', title: 'Canvas duplicate', provider: 'canvas', start_time: '2026-07-14T08:00:00' },
      { id: 'early', title: 'Earlier', provider: 'google', start_time: '2026-07-14T09:00:00' },
      { id: 'outside', title: 'Next week', provider: 'local', start_time: '2026-07-20T09:00:00' },
    ];

    const week = buildWeekModel(events, new Date(2026, 6, 14), {
      excludedProviders: ['canvas'],
    });
    const tuesday = week.find((day) => day.dateKey === '2026-07-14');

    expect(week).toHaveLength(7);
    expect(tuesday.events.map((event) => event.id)).toEqual(['early', 'late']);
    expect(week.flatMap((day) => day.events).map((event) => event.id)).not.toContain('canvas');
    expect(week.flatMap((day) => day.events).map((event) => event.id)).not.toContain('outside');
  });

  it('does not impose host-specific provider filtering by default', () => {
    const week = buildWeekModel(
      [{ id: 'canvas', title: 'Host event', provider: 'canvas', start_time: '2026-07-14T08:00:00' }],
      new Date(2026, 6, 14)
    );

    expect(week.flatMap((day) => day.events).map((event) => event.id)).toEqual(['canvas']);
  });

  it('opens the side panel before requesting a study plan and updates it without reopening', async () => {
    const messages = [];
    const proposal = { stage: 'proposed', intent: { event: { title: 'Study' } } };
    const sendMessage = vi.fn(async (message) => {
      messages.push(message);
      if (message.type === 'QUICK_STUDY_PLAN') {
        expect(messages[0]).toMatchObject({
          type: 'OPEN_SIDE_PANEL',
          context: { requestId: 'request-1', status: 'loading' },
        });
        return { status: 200, data: proposal };
      }
      return { success: true };
    });

    const result = await runAssignmentQuickAction({
      sendMessage,
      requestId: 'request-1',
      assignmentTitle: 'Midterm',
      dueDate: 'Jul 20',
      courseName: 'Biology',
    });

    expect(result).toEqual({ ok: true, data: proposal });
    expect(messages.map((message) => message.type)).toEqual([
      'OPEN_SIDE_PANEL',
      'QUICK_STUDY_PLAN',
      'UPDATE_SIDE_PANEL_CONTEXT',
    ]);
    expect(messages.filter((message) => message.type === 'OPEN_SIDE_PANEL')).toHaveLength(1);
    expect(messages[2].context).toMatchObject({
      requestId: 'request-1',
      status: 'ready',
      proposalData: proposal,
    });
  });

  it('delivers API failures to the open panel and does not report success', async () => {
    const messages = [];
    const sendMessage = vi.fn(async (message) => {
      messages.push(message);
      if (message.type === 'QUICK_STUDY_PLAN') {
        return { status: 503, data: { error: 'Assistant is temporarily unavailable' } };
      }
      return { success: true };
    });

    const result = await runAssignmentQuickAction({
      sendMessage,
      requestId: 'request-2',
      assignmentTitle: 'Final paper',
    });

    expect(result).toEqual({ ok: false, error: 'Assistant is temporarily unavailable' });
    expect(messages.map((message) => message.type)).toEqual([
      'OPEN_SIDE_PANEL',
      'QUICK_STUDY_PLAN',
      'UPDATE_SIDE_PANEL_CONTEXT',
    ]);
    expect(messages.filter((message) => message.type === 'OPEN_SIDE_PANEL')).toHaveLength(1);
    expect(messages[2].context).toMatchObject({
      requestId: 'request-2',
      status: 'error',
      errorMessage: 'Assistant is temporarily unavailable',
    });
  });

  it('preserves typed assistant limits for the side-panel upgrade card', async () => {
    const messages = [];
    const limit = {
      error: 'Weekly usage limit reached',
      code: 'USAGE_LIMIT_REACHED',
      feature: 'ai_scheduling',
      limit: 10,
      used: 10,
      remaining: 0,
      resetAt: '2026-07-20T00:00:00.000Z',
    };
    const sendMessage = vi.fn(async (message) => {
      messages.push(message);
      if (message.type === 'QUICK_STUDY_PLAN') return { status: 429, data: limit };
      return { success: true };
    });

    const result = await runAssignmentQuickAction({
      sendMessage,
      requestId: 'request-limit',
      assignmentTitle: 'Midterm',
    });

    expect(result).toEqual({ ok: false, error: 'Weekly usage limit reached' });
    expect(messages[2].context).toMatchObject({
      status: 'error',
      proposalData: limit,
    });
  });

  it('delivers rejected assistant requests to the already-open panel', async () => {
    const messages = [];
    const sendMessage = vi.fn(async (message) => {
      messages.push(message);
      if (message.type === 'QUICK_STUDY_PLAN') throw new Error('Connection lost');
      return { success: true };
    });

    const result = await runAssignmentQuickAction({
      sendMessage,
      requestId: 'request-3',
      assignmentTitle: 'Lab report',
    });

    expect(result).toEqual({ ok: false, error: 'Connection lost' });
    expect(messages.map((message) => message.type)).toEqual([
      'OPEN_SIDE_PANEL',
      'QUICK_STUDY_PLAN',
      'UPDATE_SIDE_PANEL_CONTEXT',
    ]);
    expect(messages[2].context).toMatchObject({
      requestId: 'request-3',
      status: 'error',
      errorMessage: 'Connection lost',
    });
  });
});
