/**
 * Testable helpers for the Canvas calendar embed and assignment actions.
 *
 * Kept separate from the DOM integration so the behavior can be exercised in
 * Node while still loading as a regular Manifest V3 content script.
 */
(function exposeCalendarModel(root, factory) {
  const model = factory();

  if (typeof module === 'object' && module.exports) {
    module.exports = model;
  }

  root.ScholarCalCalendarModel = model;
})(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function toLocalDateKey(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return null;

    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function startOfWeek(value, weekStartsOn = 0) {
    const date = value instanceof Date ? new Date(value) : new Date(value);
    if (Number.isNaN(date.getTime())) return null;

    date.setHours(0, 0, 0, 0);
    const offset = (date.getDay() - weekStartsOn + 7) % 7;
    date.setDate(date.getDate() - offset);
    return date;
  }

  function selectCalendarAnchor(dateKeys, now = new Date(), visibleMonth = null) {
    const validKeys = [...new Set(dateKeys)]
      .filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key))
      .sort();

    const todayKey = toLocalDateKey(now);
    if (todayKey && validKeys.includes(todayKey)) return new Date(`${todayKey}T12:00:00`);

    if (visibleMonth && /^\d{4}-\d{2}$/.test(visibleMonth)) {
      const inMonth = validKeys.filter((key) => key.startsWith(`${visibleMonth}-`));
      if (inMonth.length > 0) {
        const firstOfMonth = inMonth.find((key) => key.endsWith('-01')) || inMonth[0];
        return new Date(`${firstOfMonth}T12:00:00`);
      }
    }

    if (validKeys.length > 0) return new Date(`${validKeys[0]}T12:00:00`);
    return new Date(now);
  }

  function buildWeekModel(events, anchor, options = {}) {
    const weekStartsOn = Number.isInteger(options.weekStartsOn) ? options.weekStartsOn : 0;
    const excludedProviders = new Set(options.excludedProviders || []);
    const firstDay = startOfWeek(anchor, weekStartsOn);
    if (!firstDay) return [];

    const days = Array.from({ length: 7 }, (_, offset) => {
      const date = new Date(firstDay);
      date.setDate(firstDay.getDate() + offset);
      return {
        date,
        dateKey: toLocalDateKey(date),
        events: [],
      };
    });

    const daysByKey = new Map(days.map((day) => [day.dateKey, day]));

    for (const event of Array.isArray(events) ? events : []) {
      if (!event || excludedProviders.has(event.provider)) continue;

      const dateKey = toLocalDateKey(event.start_time);
      const day = dateKey ? daysByKey.get(dateKey) : null;
      if (day) day.events.push(event);
    }

    for (const day of days) {
      day.events.sort((left, right) => {
        const leftTime = new Date(left.start_time).getTime();
        const rightTime = new Date(right.start_time).getTime();
        if (leftTime !== rightTime) return leftTime - rightTime;
        return String(left.title || '').localeCompare(String(right.title || ''));
      });
    }

    return days;
  }

  function quickActionErrorMessage(response, error = null) {
    if (typeof response?.data?.error === 'string' && response.data.error.trim()) {
      return response.data.error.trim();
    }
    if (typeof response?.error === 'string' && response.error.trim()) {
      return response.error.trim();
    }
    if (error instanceof Error && error.message.trim()) return error.message.trim();
    return 'ScholarCal could not create a study plan. Please try again.';
  }

  async function runAssignmentQuickAction({
    sendMessage,
    requestId,
    assignmentTitle,
    dueDate = null,
    courseName = null,
  }) {
    if (typeof sendMessage !== 'function') throw new TypeError('sendMessage is required');

    const resolvedRequestId = String(requestId || '').trim();
    if (!resolvedRequestId) throw new TypeError('requestId is required');

    const baseContext = {
      source: 'canvas_assignment',
      requestId: resolvedRequestId,
      assignmentTitle: assignmentTitle || 'this assignment',
      dueDate,
      courseName,
    };

    // This must be the first extension message sent from the click handler.
    // The background opens Chrome's side panel while transient activation is
    // still available; later updates only replace its context.
    const openResponse = await sendMessage({
      type: 'OPEN_SIDE_PANEL',
      context: { ...baseContext, status: 'loading' },
    });
    if (openResponse?.error) throw new Error(openResponse.error);

    let response;
    try {
      response = await sendMessage({
        type: 'QUICK_STUDY_PLAN',
        assignmentTitle: baseContext.assignmentTitle,
        dueDate,
        courseName,
      });
    } catch (error) {
      const errorMessage = quickActionErrorMessage(null, error);
      await sendMessage({
        type: 'UPDATE_SIDE_PANEL_CONTEXT',
        context: { ...baseContext, status: 'error', errorMessage },
      });
      return { ok: false, error: errorMessage };
    }

    const status = Number(response?.status);
    if (!Number.isInteger(status) || status < 200 || status >= 300 || !response?.data) {
      const errorMessage = quickActionErrorMessage(response);
      await sendMessage({
        type: 'UPDATE_SIDE_PANEL_CONTEXT',
        context: {
          ...baseContext,
          status: 'error',
          errorMessage,
          ...(response?.data ? { proposalData: response.data } : {}),
        },
      });
      return { ok: false, error: errorMessage };
    }

    await sendMessage({
      type: 'UPDATE_SIDE_PANEL_CONTEXT',
      context: {
        ...baseContext,
        status: 'ready',
        proposalData: response.data,
      },
    });
    return { ok: true, data: response.data };
  }

  return {
    buildWeekModel,
    runAssignmentQuickAction,
    selectCalendarAnchor,
    startOfWeek,
    toLocalDateKey,
  };
});
