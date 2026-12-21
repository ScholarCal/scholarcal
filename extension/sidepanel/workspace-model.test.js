import { describe, expect, it } from 'vitest';
import './workspace-model.js';

const model = globalThis.ScholarCalWorkspaceModel;

describe('portable workspace model', () => {
  it('includes local and only writable active provider calendar targets', () => {
    const targets = model.calendarTargets([
      { id: 'g-1', provider: 'google', name: 'School', writable: true, syncEnabled: true, connectionStatus: 'active', isPrimary: true },
      { id: 'g-2', provider: 'google', name: 'Holidays', writable: false, syncEnabled: true, connectionStatus: 'active' },
      { id: 'm-1', provider: 'microsoft', name: 'Work', writable: true, syncEnabled: false, connectionStatus: 'active' },
      { id: 'c-1', provider: 'canvas', name: 'BIO 101', writable: true, syncEnabled: true, connectionStatus: 'active' },
    ]);

    expect(targets.map((target) => target.value)).toEqual(['local', 'external:g-1']);
    expect(targets[1].label).toMatch(/Google Calendar.*School.*Primary/);
  });

  it('never treats malformed values as external targets', () => {
    expect(model.parseCalendarTarget('external:abc')).toEqual({ kind: 'external', calendarId: 'abc' });
    expect(model.parseCalendarTarget('external:')).toEqual({ kind: 'local' });
    expect(model.parseCalendarTarget('local')).toEqual({ kind: 'local' });
  });

  it('includes writable shared calendars and preserves their destination kind', () => {
    const targets = model.calendarTargets([], [
      { id: 'shared-editor', name: 'Family', role: 'editor' },
      { id: 'shared-viewer', name: 'Read only', role: 'viewer' },
    ]);
    expect(targets.map((target) => target.value)).toEqual(['local', 'shared:shared-editor']);
    expect(model.parseCalendarTarget('shared:shared-editor')).toEqual({ kind: 'shared', calendarId: 'shared-editor' });
  });

  it('inherits connection state and sorts primary calendars first', () => {
    const normalized = model.normalizeCalendarWorkspace({
      connections: [{ provider: 'google', status: 'active' }],
      calendars: [
        { id: '2', provider: 'google', name: 'Zed', writable: true },
        { id: '1', provider: 'google', name: 'Main', writable: true, isPrimary: true },
      ],
    });

    expect(normalized.calendars[0].id).toBe('1');
    expect(normalized.calendars[1].connectionStatus).toBe('active');
  });

  it('tolerates empty study API payloads', () => {
    expect(model.studySummary(null)).toEqual({
      totalMinutes: 0,
      totalSessions: 0,
      engagementLevel: 'No data',
      streak: 0,
    });
    expect(model.durationLabel(135)).toBe('2h 15m');
  });
});
