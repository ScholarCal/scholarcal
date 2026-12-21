/**
 * ScholarCal Extension — Canvas LMS Content Script
 *
 * Embeds a ScholarCal week strip on the Canvas calendar, adds unobtrusive
 * event markers to the Canvas month grid, and adds assignment quick actions.
 *
 * Targets: Canvas calendar routes and course assignment routes.
 */

(async () => {
  'use strict';

  async function waitForPrivacyConsent() {
    try {
      const status = await chrome.runtime.sendMessage({ type: 'GET_CONSENT_STATUS' });
      if (status?.consented) return true;
    } catch {
      // A disabled/reloading extension has no page work to perform.
      return false;
    }

    // Keep existing Canvas tabs inert until the user explicitly accepts from
    // the popup or side panel. The only pre-consent request is the status check
    // above; no Canvas DOM is inspected before this promise resolves.
    return new Promise((resolve) => {
      let settled = false;
      function allowCanvasIntegration() {
        if (settled) return;
        settled = true;
        chrome.runtime.onMessage.removeListener(handleConsentChanged);
        resolve(true);
      }
      function handleConsentChanged(message) {
        if (message?.type !== 'CONSENT_CHANGED' || message.consented !== true) return;
        allowCanvasIntegration();
      }
      chrome.runtime.onMessage.addListener(handleConsentChanged);

      // Close the small race between the first status response and registering
      // the listener. This still requests consent state only.
      void chrome.runtime.sendMessage({ type: 'GET_CONSENT_STATUS' })
        .then((latest) => {
          if (latest?.consented) allowCanvasIntegration();
        })
        .catch(() => {});
    });
  }

  if (!(await waitForPrivacyConsent())) return;

  // Prevent double-injection
  if (window.__scholarcal_canvas_injected) return;
  window.__scholarcal_canvas_injected = true;

  const calendarModel = globalThis.ScholarCalCalendarModel;
  const CALENDAR_EMBED_ID = 'scholarcal-canvas-calendar';

  let cachedEvents = [];

  // ---------------------------------------------------------------------------
  // Utility
  // ---------------------------------------------------------------------------

  function isSameDay(d1, d2) {
    return (
      d1.getFullYear() === d2.getFullYear() &&
      d1.getMonth() === d2.getMonth() &&
      d1.getDate() === d2.getDate()
    );
  }

  function formatTime(date) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function getEventColor(event) {
    if (typeof event.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(event.color)) {
      return event.color;
    }
    // Color by provider
    const colors = {
      local: '#4a7dff',
      google: '#34a853',
      microsoft: '#0078d4',
      canvas: '#e64a3b',
    };
    return colors[event.provider] || '#4a7dff';
  }

  function isCalendarPage() {
    return /\/calendar/i.test(window.location.pathname);
  }

  function isAssignmentPage() {
    return /\/courses\/\d+\/assignments\/\d+/i.test(window.location.pathname);
  }

  function getEventTimeLabel(event) {
    if (event.all_day) return 'All day';

    const start = new Date(event.start_time);
    if (Number.isNaN(start.getTime())) return '';
    return formatTime(start);
  }

  function getEventRenderKey(events) {
    return events
      .map((event) => [
        event.id,
        event.title,
        event.start_time,
        event.end_time,
        event.all_day,
        event.provider,
        event.color,
      ].join('|'))
      .join('::');
  }

  async function openSidePanel(context) {
    try {
      await chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', context });
    } catch (err) {
      console.error('[ScholarCal Canvas] Could not open side panel:', err);
    }
  }

  // ---------------------------------------------------------------------------
  // Calendar Page — Embedded calendar + day markers
  // ---------------------------------------------------------------------------

  function getMainCalendarRoot() {
    const candidates = document.querySelectorAll(
      '#calendar-app .fc, #calendar .fc, .calendar-app .fc, #calendar-app, .calendar-app, #calendar, #content .fc'
    );
    const primary = Array.from(candidates).find((candidate) => !candidate.closest('.calendar_mini'));
    if (primary) return primary;

    // Custom Canvas themes sometimes wrap or rename the FullCalendar root but
    // keep the standard route-level content container. A calendar-page-only
    // fallback is preferable to silently rendering nothing.
    return document.querySelector('#content, #content-wrapper [role="main"], main[role="main"]');
  }

  function getVisibleMonth() {
    const title = document.querySelector(
      '.fc-toolbar-title, .fc-center h2, #calendar_header h2, .calendar_header h2'
    )?.textContent?.trim();

    if (!title) return null;

    const parsed = new Date(`${title} 1`);
    if (Number.isNaN(parsed.getTime())) return null;
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}`;
  }

  function createEmbedEvent(event) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'scholarcal-embed-event';
    button.title = `${event.title || 'Untitled event'}${getEventTimeLabel(event) ? ` — ${getEventTimeLabel(event)}` : ''}`;

    const indicator = document.createElement('span');
    indicator.className = 'scholarcal-embed-event-indicator';
    indicator.style.setProperty('--sc-event-color', getEventColor(event));

    const copy = document.createElement('span');
    copy.className = 'scholarcal-embed-event-copy';

    const time = document.createElement('span');
    time.className = 'scholarcal-embed-event-time';
    time.textContent = getEventTimeLabel(event);

    const title = document.createElement('span');
    title.className = 'scholarcal-embed-event-title';
    title.textContent = event.title || 'Untitled event';

    copy.append(time, title);
    button.append(indicator, copy);
    button.addEventListener('click', () => {
      openSidePanel({
        source: 'canvas_calendar',
        eventId: event.id,
        eventTitle: event.title || null,
      });
    });
    return button;
  }

  function injectEmbeddedCalendar() {
    if (!isCalendarPage() || !calendarModel) return;

    const calendarRoot = getMainCalendarRoot();
    if (!calendarRoot?.parentElement) return;

    const datedCells = Array.from(calendarRoot.querySelectorAll('[data-date], [data-day]'));
    const visibleDateKeys = datedCells
      .map((cell) => cell.getAttribute('data-date') || cell.getAttribute('data-day'))
      .filter(Boolean);
    const firstCurrentMonthKey = datedCells
      .filter((cell) => !cell.matches('.fc-other-month, .fc-day-other'))
      .map((cell) => cell.getAttribute('data-date') || cell.getAttribute('data-day'))
      .find((key) => /^\d{4}-\d{2}-\d{2}$/.test(key || ''));
    const visibleMonth = firstCurrentMonthKey?.slice(0, 7) || getVisibleMonth();

    const anchor = calendarModel.selectCalendarAnchor(
      visibleDateKeys,
      new Date(),
      visibleMonth
    );
    const week = calendarModel.buildWeekModel(cachedEvents, anchor, {
      excludedProviders: ['canvas'],
    });
    if (week.length === 0) return;

    let embed = document.getElementById(CALENDAR_EMBED_ID);
    if (!embed) {
      embed = document.createElement('section');
      embed.id = CALENDAR_EMBED_ID;
      embed.className = 'scholarcal-calendar-embed';
      embed.dataset.scholarcalOwned = 'calendar-embed';
      embed.setAttribute('aria-label', 'ScholarCal calendar');
      calendarRoot.parentElement.insertBefore(embed, calendarRoot);
    } else if (embed.parentElement !== calendarRoot.parentElement || embed.nextElementSibling !== calendarRoot) {
      calendarRoot.parentElement.insertBefore(embed, calendarRoot);
    }

    const renderKey = [
      week[0].dateKey,
      week[week.length - 1].dateKey,
      getEventRenderKey(week.flatMap((day) => day.events)),
    ].join('::');
    if (embed.dataset.renderKey === renderKey) return;
    embed.dataset.renderKey = renderKey;

    const header = document.createElement('header');
    header.className = 'scholarcal-embed-header';

    const identity = document.createElement('div');
    identity.className = 'scholarcal-embed-identity';
    const icon = document.createElement('img');
    icon.src = chrome.runtime.getURL('icons/icon-32.png');
    icon.alt = '';
    icon.className = 'scholarcal-embed-logo';
    const headingCopy = document.createElement('div');
    const heading = document.createElement('h2');
    heading.className = 'scholarcal-embed-title';
    heading.textContent = 'ScholarCal week';
    const range = document.createElement('p');
    range.className = 'scholarcal-embed-range';
    const first = week[0].date;
    const last = week[week.length - 1].date;
    range.textContent = `${first.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${last.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
    headingCopy.append(heading, range);
    identity.append(icon, headingCopy);

    const eventCount = week.reduce((count, day) => count + day.events.length, 0);
    const actions = document.createElement('div');
    actions.className = 'scholarcal-embed-actions';
    const status = document.createElement('span');
    status.className = 'scholarcal-embed-status';
    status.textContent = `${eventCount} synced event${eventCount === 1 ? '' : 's'}`;
    const openWorkspace = document.createElement('button');
    openWorkspace.type = 'button';
    openWorkspace.className = 'scholarcal-embed-open';
    openWorkspace.textContent = 'Open workspace';
    openWorkspace.addEventListener('click', () => {
      openSidePanel({ source: 'canvas_calendar' });
    });
    actions.append(status, openWorkspace);
    header.append(identity, actions);

    const grid = document.createElement('div');
    grid.className = 'scholarcal-embed-week';
    grid.setAttribute('role', 'list');
    const todayKey = calendarModel.toLocalDateKey(new Date());

    for (const day of week) {
      const dayCard = document.createElement('article');
      dayCard.className = 'scholarcal-embed-day';
      dayCard.setAttribute('role', 'listitem');
      if (day.dateKey === todayKey) dayCard.classList.add('scholarcal-embed-day-today');

      const dayHeader = document.createElement('div');
      dayHeader.className = 'scholarcal-embed-day-header';
      const weekday = document.createElement('span');
      weekday.className = 'scholarcal-embed-weekday';
      weekday.textContent = day.date.toLocaleDateString([], { weekday: 'short' });
      const dayNumber = document.createElement('span');
      dayNumber.className = 'scholarcal-embed-day-number';
      dayNumber.textContent = String(day.date.getDate());
      dayHeader.append(weekday, dayNumber);
      dayCard.appendChild(dayHeader);

      if (day.events.length === 0) {
        const empty = document.createElement('span');
        empty.className = 'scholarcal-embed-empty';
        empty.textContent = 'Clear';
        dayCard.appendChild(empty);
      } else {
        day.events.slice(0, 3).forEach((event) => dayCard.appendChild(createEmbedEvent(event)));

        if (day.events.length > 3) {
          const overflow = document.createElement('span');
          overflow.className = 'scholarcal-embed-overflow';
          overflow.textContent = `+${day.events.length - 3} more`;
          dayCard.appendChild(overflow);
        }
      }

      grid.appendChild(dayCard);
    }

    embed.replaceChildren(header, grid);
  }

  function injectCalendarOverlays() {
    if (!isCalendarPage()) return;

    // Canvas uses several calendar view implementations. We look for the
    // standard month grid first (table.fc-border-separate or div.fc-daygrid),
    // then fall back to the mini-calendar widget.
    const dayCells = document.querySelectorAll(
      // FullCalendar v4/v5 day grid cells
      '.fc-daygrid-day, ' +
      // FullCalendar v3 (older Canvas)
      'td.fc-day, ' +
      // Canvas mini-calendar
      '.calendar_mini .day_cell'
    );

    if (dayCells.length === 0) return;

    dayCells.forEach((cell) => {
      const dateAttr =
        cell.getAttribute('data-date') || // FC v4/v5
        cell.getAttribute('data-day') ||   // older Canvas
        cell.getAttribute('data-date');

      if (!dateAttr) return;

      const cellDate = new Date(dateAttr + 'T00:00:00');
      if (isNaN(cellDate.getTime())) return;

      const dayEvents = cachedEvents.filter((event) => {
        if (event.provider === 'canvas') return false; // Don't overlay Canvas events on Canvas
        const start = new Date(event.start_time);
        return isSameDay(start, cellDate);
      });

      const target =
        cell.querySelector('.fc-daygrid-day-frame') ||
        cell.querySelector('.fc-day-content') ||
        cell;
      const existingOverlay = target.querySelector('.scholarcal-overlay');

      if (dayEvents.length === 0) {
        existingOverlay?.remove();
        return;
      }

      const renderKey = getEventRenderKey(dayEvents);
      if (existingOverlay?.dataset.renderKey === renderKey) return;
      existingOverlay?.remove();

      // Create the overlay container
      const overlay = document.createElement('div');
      overlay.className = 'scholarcal-overlay';
      overlay.dataset.scholarcalOwned = 'day-overlay';
      overlay.dataset.renderKey = renderKey;

      // Limit visible dots to 3, show "+N" for overflow
      const maxVisible = 3;
      const visible = dayEvents.slice(0, maxVisible);
      const overflow = dayEvents.length - maxVisible;

      visible.forEach((event) => {
        const dot = document.createElement('div');
        dot.className = 'scholarcal-dot';
        dot.style.setProperty('--sc-event-color', getEventColor(event));
        dot.title = `${event.title || 'Untitled event'} — ${getEventTimeLabel(event)}`;

        // Click dot to open side panel with event details
        dot.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          openSidePanel({ source: 'canvas_calendar', eventId: event.id });
        });

        overlay.appendChild(dot);
      });

      if (overflow > 0) {
        const more = document.createElement('div');
        more.className = 'scholarcal-more';
        more.textContent = `+${overflow}`;
        overlay.appendChild(more);
      }

      // Popover on hover — shows full event list for this day
      const popover = createDayPopover(dayEvents, cellDate);
      overlay.appendChild(popover);

      overlay.addEventListener('mouseenter', () => {
        popover.classList.add('scholarcal-popover-visible');
      });
      overlay.addEventListener('mouseleave', () => {
        popover.classList.remove('scholarcal-popover-visible');
      });

      // Insert into the cell. For FC cells, try the day-frame or events container.
      target.style.position = 'relative';
      target.appendChild(overlay);
    });
  }

  function renderCalendarIntegration() {
    injectEmbeddedCalendar();
    injectCalendarOverlays();
  }

  function createDayPopover(events, date) {
    const popover = document.createElement('div');
    popover.className = 'scholarcal-popover';

    const header = document.createElement('div');
    header.className = 'scholarcal-popover-header';
    const logo = document.createElement('img');
    logo.src = chrome.runtime.getURL('icons/icon-16.png');
    logo.alt = '';
    logo.className = 'scholarcal-popover-logo';
    const label = document.createElement('span');
    label.textContent = `ScholarCal — ${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
    header.append(logo, label);
    popover.appendChild(header);

    events.forEach((event) => {
      const item = document.createElement('div');
      item.className = 'scholarcal-popover-event';

      const startTime = new Date(event.start_time);
      const endTime = new Date(event.end_time);

      const dot = document.createElement('div');
      dot.className = 'scholarcal-popover-event-dot';
      dot.style.background = getEventColor(event);
      const info = document.createElement('div');
      info.className = 'scholarcal-popover-event-info';
      const title = document.createElement('div');
      title.className = 'scholarcal-popover-event-title';
      title.textContent = event.title || 'Untitled event';
      const time = document.createElement('div');
      time.className = 'scholarcal-popover-event-time';
      time.textContent = event.all_day ? 'All day' : `${formatTime(startTime)} – ${formatTime(endTime)}`;
      info.append(title, time);
      item.append(dot, info);
      popover.appendChild(item);
    });

    return popover;
  }

  // ---------------------------------------------------------------------------
  // Assignment Page — Quick-action button
  // ---------------------------------------------------------------------------

  function injectAssignmentQuickAction() {
    if (!isAssignmentPage()) return;

    // Don't inject twice
    if (document.querySelector('.scholarcal-quick-action')) return;

    // Find the assignment title and due date
    const titleEl = document.querySelector(
      'h1.title, ' +
      '.assignment-title h1, ' +
      '#assignment_show .title, ' +
      'h2.title'
    );

    const dueDateEl = document.querySelector(
      '.assignment_dates .date_text, ' +
      '.due_date_display, ' +
      '.date-due, ' +
      '.assignment-date-available .date_text'
    );

    // Get course name from breadcrumb
    const courseEl = document.querySelector(
      '#breadcrumbs .ellipsible:last-of-type, ' +
      '.ic-app-crumbs li:nth-child(2) a'
    );

    const title = titleEl?.textContent?.trim() || 'this assignment';
    const dueDate = dueDateEl?.textContent?.trim() || null;
    const courseName = courseEl?.textContent?.trim() || null;

    // Create the button
    const btn = document.createElement('button');
    btn.className = 'scholarcal-quick-action';
    btn.dataset.scholarcalOwned = 'assignment-action';
    btn.innerHTML = `
      <img src="${chrome.runtime.getURL('icons/icon-16.png')}" alt="" class="scholarcal-qa-icon">
      <span>Schedule study time</span>
    `;

    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      btn.disabled = true;
      btn.classList.add('scholarcal-qa-loading');

      try {
        const requestId = globalThis.crypto?.randomUUID?.()
          || `canvas-assignment-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const result = await calendarModel.runAssignmentQuickAction({
          sendMessage: (message) => chrome.runtime.sendMessage(message),
          requestId,
          assignmentTitle: title,
          dueDate,
          courseName,
        });

        if (!result.ok) throw new Error(result.error);

        btn.classList.remove('scholarcal-qa-loading');
        btn.classList.add('scholarcal-qa-success');
        btn.querySelector('span').textContent = 'Study plan created!';

        setTimeout(() => {
          btn.classList.remove('scholarcal-qa-success');
          btn.querySelector('span').textContent = 'Schedule study time';
          btn.disabled = false;
        }, 3000);
      } catch (err) {
        console.error('[ScholarCal] Quick action error:', err);
        btn.disabled = false;
        btn.classList.remove('scholarcal-qa-loading');
        btn.querySelector('span').textContent = 'Error — try again';
        setTimeout(() => {
          btn.querySelector('span').textContent = 'Schedule study time';
        }, 2000);
      }
    });

    // Insert the button near the title or due date area
    const insertTarget =
      titleEl?.parentElement ||
      document.querySelector('.assignment-title') ||
      document.querySelector('#assignment_show');

    if (insertTarget) {
      insertTarget.insertAdjacentElement('afterend', btn);
    }
  }

  // ---------------------------------------------------------------------------
  // MutationObserver — handle Canvas SPA navigation
  // ---------------------------------------------------------------------------

  let debounceTimer = null;

  function isScholarCalOwnedNode(node) {
    if (!(node instanceof Element)) return false;
    return Boolean(
      node.matches('[data-scholarcal-owned]') ||
      node.closest('[data-scholarcal-owned]')
    );
  }

  function isScholarCalOnlyMutation(mutation) {
    if (mutation.target instanceof Element && mutation.target.closest('[data-scholarcal-owned]')) {
      return true;
    }

    const changedNodes = [...mutation.addedNodes, ...mutation.removedNodes];
    return changedNodes.length > 0 && changedNodes.every(isScholarCalOwnedNode);
  }

  function handleDomChange(mutations) {
    if (mutations.length > 0 && mutations.every(isScholarCalOnlyMutation)) return;

    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (isCalendarPage()) {
        renderCalendarIntegration();
      }
      if (isAssignmentPage()) {
        injectAssignmentQuickAction();
      }
    }, 300);
  }

  const observer = new MutationObserver(handleDomChange);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });

  // ---------------------------------------------------------------------------
  // Listen for event updates from the service worker
  // ---------------------------------------------------------------------------

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'EVENTS_UPDATED') {
      cachedEvents = message.events || [];
      renderCalendarIntegration();
    }
  });

  // ---------------------------------------------------------------------------
  // Initial load
  // ---------------------------------------------------------------------------

  async function initialize() {
    // Mount the shell immediately. Authentication refresh and event fetching
    // can take a moment, but should never make the integration appear absent.
    if (isCalendarPage()) {
      renderCalendarIntegration();
    }

    if (isAssignmentPage()) {
      injectAssignmentQuickAction();
    }

    try {
      const response = await chrome.runtime.sendMessage({ type: 'GET_EVENTS' });
      if (response?.events) {
        cachedEvents = response.events;
      }
    } catch (err) {
      console.error('[ScholarCal Canvas] Failed to fetch events:', err);
    }

    if (isCalendarPage()) renderCalendarIntegration();
  }

  // Wait for Canvas to finish rendering
  if (document.readyState === 'complete') {
    initialize();
  } else {
    window.addEventListener('load', initialize);
  }
})();
