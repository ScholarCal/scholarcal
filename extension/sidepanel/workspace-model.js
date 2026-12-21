(function initWorkspaceModel(globalScope) {
  'use strict';

  const PROVIDER_ORDER = ['google', 'microsoft', 'canvas', 'apple'];
  const PROVIDER_LABELS = Object.freeze({
    google: 'Google Calendar',
    microsoft: 'Microsoft Calendar',
    canvas: 'Canvas',
    apple: 'Apple Calendar',
  });

  function providerLabel(provider) {
    return PROVIDER_LABELS[provider] || String(provider || 'Calendar');
  }

  function normalizeCalendarWorkspace(payload) {
    const connections = Array.isArray(payload?.connections) ? payload.connections : [];
    const calendars = Array.isArray(payload?.calendars) ? payload.calendars : [];
    const connectionByProvider = new Map(connections.map((connection) => [connection.provider, connection]));

    return {
      connections: [...connections].sort((left, right) => {
        const leftIndex = PROVIDER_ORDER.indexOf(left.provider);
        const rightIndex = PROVIDER_ORDER.indexOf(right.provider);
        return (leftIndex < 0 ? 99 : leftIndex) - (rightIndex < 0 ? 99 : rightIndex);
      }),
      calendars: calendars
        .map((calendar) => ({
          ...calendar,
          provider: calendar.provider || 'unknown',
          connectionStatus: calendar.connectionStatus
            || connectionByProvider.get(calendar.provider)?.status
            || 'unknown',
          syncEnabled: calendar.syncEnabled !== false,
          writable: calendar.writable === true,
        }))
        .sort((left, right) => {
          if (left.provider !== right.provider) {
            return PROVIDER_ORDER.indexOf(left.provider) - PROVIDER_ORDER.indexOf(right.provider);
          }
          if (left.isPrimary !== right.isPrimary) return left.isPrimary ? -1 : 1;
          return String(left.name || '').localeCompare(String(right.name || ''));
        }),
    };
  }

  function calendarTargets(calendars, sharedCalendars = []) {
    return [
      { value: 'local', label: 'ScholarCal · Personal', kind: 'local' },
      ...sharedCalendars
        .filter((calendar) => calendar && ['owner', 'editor'].includes(calendar.role) && typeof calendar.id === 'string')
        .map((calendar) => ({
          value: `shared:${calendar.id}`,
          label: `ScholarCal · ${calendar.name || 'Shared calendar'} (${calendar.role})`,
          kind: 'shared',
          calendarId: calendar.id,
        })),
      ...calendars
        .filter((calendar) => (
          calendar.writable === true
          && calendar.syncEnabled !== false
          && calendar.connectionStatus === 'active'
          && (calendar.provider === 'google' || calendar.provider === 'microsoft')
        ))
        .map((calendar) => ({
          value: `external:${calendar.id}`,
          label: `${providerLabel(calendar.provider)} · ${calendar.name}${calendar.isPrimary ? ' (Primary)' : ''}`,
          kind: 'external',
          calendarId: calendar.id,
          provider: calendar.provider,
        })),
    ];
  }

  function parseCalendarTarget(value) {
    if (typeof value === 'string' && value.startsWith('shared:') && value.length > 7) {
      return { kind: 'shared', calendarId: value.slice(7) };
    }
    if (typeof value === 'string' && value.startsWith('external:') && value.length > 9) {
      return { kind: 'external', calendarId: value.slice(9) };
    }
    return { kind: 'local' };
  }

  function studySummary(payload) {
    const report = payload?.report || {};
    return {
      totalMinutes: Number(report.totalMinutes) || 0,
      totalSessions: Number(report.totalSessions) || 0,
      engagementLevel: report.engagementLevel || 'No data',
      streak: Number(payload?.streak) || 0,
    };
  }

  function durationLabel(minutes) {
    const safeMinutes = Math.max(0, Math.round(Number(minutes) || 0));
    if (safeMinutes < 60) return `${safeMinutes}m`;
    const hours = Math.floor(safeMinutes / 60);
    const remainder = safeMinutes % 60;
    return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
  }

  const api = Object.freeze({
    normalizeCalendarWorkspace,
    calendarTargets,
    parseCalendarTarget,
    providerLabel,
    studySummary,
    durationLabel,
  });

  globalScope.ScholarCalWorkspaceModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
