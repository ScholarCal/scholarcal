(function initPortableWorkspace(globalScope) {
  'use strict';

  const model = globalScope.ScholarCalWorkspaceModel;
  const TIMER_KEY = 'scholarcal.study.timer';
  const state = {
    root: null,
    calendars: [],
    connections: [],
    study: { courses: [], sessions: [], report: null, streak: 0 },
    timer: readTimer(),
    timerInterval: null,
  };

  function readTimer() {
    try {
      const value = JSON.parse(localStorage.getItem(TIMER_KEY) || 'null');
      return value && typeof value.courseId === 'string' && Number.isFinite(value.startedAt)
        ? value
        : null;
    } catch {
      return null;
    }
  }

  function saveTimer(value) {
    state.timer = value;
    if (value) localStorage.setItem(TIMER_KEY, JSON.stringify(value));
    else localStorage.removeItem(TIMER_KEY);
    renderTimer();
  }

  function isSuccessful(response) {
    return response && response.status >= 200 && response.status < 300;
  }

  function errorText(response, fallback) {
    const raw = response?.data?.error || response?.error;
    if (typeof raw === 'string') return raw;
    return fallback;
  }

  function setStatus(message = '', tone = 'neutral') {
    const status = state.root?.querySelector('[data-sc-workspace-status]');
    if (!status) return;
    status.textContent = message;
    status.dataset.tone = tone;
    status.hidden = !message;
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function providerDetail(connection) {
    const status = connection.status || 'unknown';
    const email = connection.email ? ` · ${connection.email}` : '';
    if (!connection.lastSyncAt) return `${status}${email}`;
    const date = new Date(connection.lastSyncAt);
    const lastSync = Number.isNaN(date.getTime()) ? '' : ` · Synced ${date.toLocaleDateString()}`;
    return `${status}${email}${lastSync}`;
  }

  function updateTargetSelect() {
    const select = document.querySelector('#add-calendar-target');
    if (!select || !model) return;
    const previous = select.value;
    select.replaceChildren();
    for (const target of model.calendarTargets(state.calendars)) {
      const option = document.createElement('option');
      option.value = target.value;
      option.textContent = target.label;
      select.appendChild(option);
    }
    if ([...select.options].some((option) => option.value === previous)) select.value = previous;
  }

  function renderConnections() {
    const list = state.root?.querySelector('[data-sc-connection-list]');
    if (!list) return;
    list.replaceChildren();

    if (state.connections.length === 0) {
      list.appendChild(element('p', 'sc-workspace-empty', 'No connected calendars yet. Connect one in ScholarCal Settings.'));
      return;
    }

    for (const connection of state.connections) {
      const row = element('div', 'sc-workspace-row');
      const dot = element('span', 'sc-workspace-dot');
      const main = element('div', 'sc-workspace-row-main');
      main.append(
        element('div', 'sc-workspace-row-title', model.providerLabel(connection.provider)),
        element('div', 'sc-workspace-row-detail', providerDetail(connection)),
      );
      row.append(dot, main);

      if (['google', 'microsoft', 'canvas'].includes(connection.provider)) {
        const button = element('button', 'sc-workspace-action', 'Sync');
        button.type = 'button';
        button.disabled = connection.status !== 'active';
        button.addEventListener('click', async () => {
          button.disabled = true;
          button.textContent = 'Syncing…';
          const response = await chrome.runtime.sendMessage({
            type: 'SYNC_CALENDAR_PROVIDER',
            provider: connection.provider,
          });
          if (isSuccessful(response)) {
            setStatus(`${model.providerLabel(connection.provider)} synced.`, 'success');
            await loadCalendars();
          } else {
            setStatus(errorText(response, 'Calendar sync failed.'), 'error');
          }
          button.disabled = false;
          button.textContent = 'Sync';
        });
        row.appendChild(button);
      }
      list.appendChild(row);
    }
  }

  function renderCalendars() {
    const list = state.root?.querySelector('[data-sc-calendar-list]');
    if (!list) return;
    list.replaceChildren();

    if (state.calendars.length === 0) {
      list.appendChild(element('p', 'sc-workspace-empty', 'Sync a provider to discover its calendars.'));
      updateTargetSelect();
      return;
    }

    for (const calendar of state.calendars) {
      const row = element('label', 'sc-workspace-row');
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.className = 'sc-workspace-toggle';
      toggle.checked = calendar.syncEnabled !== false;
      toggle.disabled = calendar.connectionStatus !== 'active';
      toggle.title = 'Include this calendar in ScholarCal sync';
      toggle.addEventListener('change', async () => {
        toggle.disabled = true;
        const response = await chrome.runtime.sendMessage({
          type: 'SET_CALENDAR_SYNC_ENABLED',
          calendarId: calendar.id,
          syncEnabled: toggle.checked,
        });
        if (!isSuccessful(response)) {
          toggle.checked = !toggle.checked;
          setStatus(errorText(response, 'Could not update this calendar.'), 'error');
        } else {
          calendar.syncEnabled = toggle.checked;
          setStatus(`${calendar.name} ${toggle.checked ? 'enabled' : 'hidden'}.`, 'success');
          updateTargetSelect();
        }
        toggle.disabled = calendar.connectionStatus !== 'active';
      });

      const dot = element('span', 'sc-workspace-dot');
      dot.style.backgroundColor = calendar.color || '#4a7dff';
      const main = element('div', 'sc-workspace-row-main');
      const badges = [
        model.providerLabel(calendar.provider),
        calendar.isPrimary ? 'Primary' : '',
        calendar.writable ? 'Writable' : 'Read only',
      ].filter(Boolean).join(' · ');
      main.append(
        element('div', 'sc-workspace-row-title', calendar.name || 'Untitled calendar'),
        element('div', 'sc-workspace-row-detail', badges),
      );
      row.append(toggle, dot, main);
      list.appendChild(row);
    }
    updateTargetSelect();
  }

  async function loadCalendars() {
    const response = await chrome.runtime.sendMessage({ type: 'GET_CONNECTED_CALENDARS' });
    if (!isSuccessful(response)) {
      setStatus(errorText(response, 'Connected calendars are unavailable.'), 'error');
      return;
    }
    const normalized = model.normalizeCalendarWorkspace(response.data);
    state.connections = normalized.connections;
    state.calendars = normalized.calendars;
    renderConnections();
    renderCalendars();
  }

  function setCourseOptions() {
    const select = state.root?.querySelector('[data-sc-study-course]');
    if (!select) return;
    const previous = select.value || state.timer?.courseId || '';
    select.replaceChildren(new Option('Select a course…', ''));
    for (const course of state.study.courses) {
      select.appendChild(new Option(course.name, course.id));
    }
    if ([...select.options].some((option) => option.value === previous)) select.value = previous;
  }

  function renderStudySummary() {
    const summary = model.studySummary(state.study);
    const minutes = state.root?.querySelector('[data-sc-study-minutes-total]');
    const sessions = state.root?.querySelector('[data-sc-study-session-total]');
    const streak = state.root?.querySelector('[data-sc-study-streak]');
    const engagement = state.root?.querySelector('[data-sc-study-engagement]');
    if (minutes) minutes.textContent = model.durationLabel(summary.totalMinutes);
    if (sessions) sessions.textContent = String(summary.totalSessions);
    if (streak) streak.textContent = String(summary.streak);
    if (engagement) engagement.textContent = `${summary.engagementLevel} engagement · Last 30 days`;
  }

  function renderSessions() {
    const list = state.root?.querySelector('[data-sc-session-list]');
    if (!list) return;
    list.replaceChildren();
    if (state.study.sessions.length === 0) {
      list.appendChild(element('p', 'sc-workspace-empty', 'No study sessions logged yet.'));
      return;
    }
    for (const session of state.study.sessions.slice(0, 8)) {
      const row = element('div', 'sc-workspace-row');
      const dot = element('span', 'sc-workspace-dot');
      dot.style.backgroundColor = session.study_courses?.color || '#6366f1';
      const main = element('div', 'sc-workspace-row-main');
      const logged = new Date(session.logged_at);
      main.append(
        element('div', 'sc-workspace-row-title', session.study_courses?.name || 'Study session'),
        element(
          'div',
          'sc-workspace-row-detail',
          `${model.durationLabel(session.duration_minutes)} · ${Number.isNaN(logged.getTime()) ? '' : logged.toLocaleDateString()}${session.notes ? ` · ${session.notes}` : ''}`,
        ),
      );
      row.append(dot, main);
      list.appendChild(row);
    }
  }

  function renderStudy() {
    setCourseOptions();
    renderStudySummary();
    renderSessions();
    renderTimer();
  }

  async function loadStudy() {
    const response = await chrome.runtime.sendMessage({ type: 'GET_STUDY_WORKSPACE' });
    if (!isSuccessful(response)) {
      setStatus(errorText(response, 'Study tracker is unavailable.'), 'error');
      return;
    }
    state.study = response.data;
    renderStudy();
  }

  async function logSession(session, successMessage = 'Study session logged.') {
    const response = await chrome.runtime.sendMessage({ type: 'LOG_STUDY_SESSION', session });
    if (!isSuccessful(response)) {
      setStatus(errorText(response, 'Could not log the study session.'), 'error');
      return false;
    }
    setStatus(successMessage, 'success');
    await loadStudy();
    return true;
  }

  function elapsedTimerMinutes() {
    return state.timer ? Math.max(1, Math.round((Date.now() - state.timer.startedAt) / 60_000)) : 0;
  }

  function renderTimer() {
    const button = state.root?.querySelector('[data-sc-study-timer]');
    if (!button) return;
    if (!state.timer) {
      button.dataset.active = 'false';
      button.textContent = 'Start timer';
      clearInterval(state.timerInterval);
      state.timerInterval = null;
      return;
    }
    button.dataset.active = 'true';
    button.textContent = `Stop · ${model.durationLabel(elapsedTimerMinutes())}`;
    if (!state.timerInterval) {
      state.timerInterval = setInterval(renderTimer, 15_000);
    }
  }

  async function toggleTimer() {
    const courseId = state.root?.querySelector('[data-sc-study-course]')?.value || '';
    if (!state.timer) {
      if (!courseId) {
        setStatus('Select a course before starting the timer.', 'error');
        return;
      }
      saveTimer({ courseId, startedAt: Date.now() });
      setStatus('Study timer started.', 'success');
      return;
    }

    const timer = state.timer;
    const duration = elapsedTimerMinutes();
    const succeeded = await logSession({
      course_id: timer.courseId,
      duration_minutes: duration,
      source: 'timer',
      notes: 'Tracked from the ScholarCal extension',
      logged_at: new Date(timer.startedAt).toISOString(),
    }, `Timer stopped and ${model.durationLabel(duration)} logged.`);
    if (succeeded) saveTimer(null);
  }

  function bindShell() {
    state.root.querySelectorAll('[data-sc-workspace-section-button]').forEach((button) => {
      button.addEventListener('click', () => {
        state.root.querySelectorAll('[data-sc-workspace-section-button]').forEach((candidate) => {
          candidate.setAttribute('aria-selected', String(candidate === button));
        });
        state.root.querySelectorAll('[data-sc-workspace-section]').forEach((section) => {
          section.dataset.active = String(section.dataset.scWorkspaceSection === button.dataset.scWorkspaceSectionButton);
        });
      });
    });

    state.root.querySelector('[data-sc-open-settings]')?.addEventListener('click', () => {
      void chrome.runtime.sendMessage({ type: 'OPEN_SCHOLARCAL_PAGE', path: '/settings' });
    });
    state.root.querySelector('[data-sc-open-study]')?.addEventListener('click', () => {
      void chrome.runtime.sendMessage({ type: 'OPEN_SCHOLARCAL_PAGE', path: '/study' });
    });

    state.root.querySelector('[data-sc-study-form]')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const courseId = state.root.querySelector('[data-sc-study-course]').value;
      const minutes = Number(state.root.querySelector('[data-sc-study-minutes]').value);
      const notes = state.root.querySelector('[data-sc-study-notes]').value.trim();
      if (!courseId || !Number.isFinite(minutes) || minutes <= 0) {
        setStatus('Select a course and enter study minutes.', 'error');
        return;
      }
      const success = await logSession({
        course_id: courseId,
        duration_minutes: minutes,
        source: 'manual',
        notes: notes || null,
      });
      if (success) {
        state.root.querySelector('[data-sc-study-minutes]').value = '';
        state.root.querySelector('[data-sc-study-notes]').value = '';
      }
    });

    state.root.querySelector('[data-sc-study-timer]')?.addEventListener('click', () => {
      void toggleTimer();
    });

    state.root.querySelector('[data-sc-course-form]')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = state.root.querySelector('[data-sc-course-name]');
      const name = input.value.trim();
      if (!name) return;
      const response = await chrome.runtime.sendMessage({
        type: 'CREATE_STUDY_COURSE',
        course: { name, weight: 0.2, color: '#6366f1' },
      });
      if (isSuccessful(response)) {
        input.value = '';
        setStatus(`${name} added.`, 'success');
        await loadStudy();
      } else {
        setStatus(errorText(response, 'Could not add the course.'), 'error');
      }
    });
  }

  function shellMarkup() {
    return `
      <div class="sc-workspace">
        <nav class="sc-workspace-switcher" aria-label="Workspace sections">
          <button type="button" aria-selected="true" data-sc-workspace-section-button="study">Study</button>
          <button type="button" aria-selected="false" data-sc-workspace-section-button="calendars">Calendars</button>
          <button type="button" aria-selected="false" data-sc-workspace-section-button="notes">Notes</button>
        </nav>

        <section class="sc-workspace-section" data-active="false" data-sc-workspace-section="calendars">
          <div class="sc-workspace-stack">
            <header class="sc-workspace-heading">
              <div><h2>Connected calendars</h2><p>Sync and choose where new events are created.</p></div>
              <button type="button" class="sc-workspace-action" data-sc-open-settings>Settings</button>
            </header>
            <article class="sc-workspace-card"><h3>Connections</h3><div class="sc-workspace-stack" data-sc-connection-list></div></article>
            <article class="sc-workspace-card"><h3>Calendars</h3><div class="sc-workspace-stack" data-sc-calendar-list></div></article>
          </div>
        </section>

        <section class="sc-workspace-section" data-active="true" data-sc-workspace-section="study">
          <div class="sc-workspace-stack">
            <header class="sc-workspace-heading">
              <div><h2>Study tracker</h2><p data-sc-study-engagement>Last 30 days</p></div>
              <button type="button" class="sc-workspace-action" data-sc-open-study>Full tracker</button>
            </header>
            <div class="sc-workspace-stats">
              <div class="sc-workspace-stat"><strong data-sc-study-minutes-total>0m</strong><span>Study time</span></div>
              <div class="sc-workspace-stat"><strong data-sc-study-session-total>0</strong><span>Sessions</span></div>
              <div class="sc-workspace-stat"><strong data-sc-study-streak>0</strong><span>Day streak</span></div>
            </div>
            <article class="sc-workspace-card">
              <h3>Log a session</h3>
              <form class="sc-workspace-form" data-sc-study-form>
                <select class="sc-workspace-input" data-sc-study-course><option value="">Select a course…</option></select>
                <div class="sc-workspace-form-grid">
                  <input class="sc-workspace-input" type="text" maxlength="500" placeholder="Notes (optional)" data-sc-study-notes>
                  <input class="sc-workspace-input" type="number" min="1" max="1440" placeholder="Minutes" data-sc-study-minutes>
                </div>
                <div class="sc-workspace-form-actions">
                  <button class="sc-workspace-primary" type="submit">Log session</button>
                  <button class="sc-workspace-action sc-workspace-timer" type="button" data-active="false" data-sc-study-timer>Start timer</button>
                </div>
              </form>
            </article>
            <article class="sc-workspace-card">
              <h3>Add a course</h3>
              <form class="sc-workspace-form-grid" data-sc-course-form>
                <input class="sc-workspace-input" type="text" maxlength="100" placeholder="Course name" required data-sc-course-name>
                <button class="sc-workspace-action" type="submit">Add course</button>
              </form>
            </article>
            <article class="sc-workspace-card"><h3>Recent sessions</h3><div class="sc-workspace-stack" data-sc-session-list></div></article>
          </div>
        </section>

        <section class="sc-workspace-section" data-active="false" data-sc-workspace-section="notes">
          <div id="sc-workspace-notes"></div>
        </section>

        <p class="sc-workspace-status" role="status" aria-live="polite" hidden data-sc-workspace-status></p>
      </div>
    `;
  }

  async function reload(area) {
    if (!state.root) return;
    if (!area || area === 'calendars') await loadCalendars();
    if (!area || area === 'study') await loadStudy();
    if (area === 'notes') {
      const notesRoot = state.root.querySelector('#sc-workspace-notes .sc-notes-workspace');
      if (notesRoot) await globalScope.ScholarCalNotesWorkspace?.reload(notesRoot);
    }
  }

  async function mount(container) {
    if (!container || container.dataset.scWorkspaceMounted === 'true') return;
    if (!model) throw new Error('ScholarCalWorkspaceModel must load before workspace.js');
    container.dataset.scWorkspaceMounted = 'true';
    container.innerHTML = shellMarkup();
    state.root = container;
    bindShell();
    globalScope.ScholarCalNotesWorkspace?.mount(container.querySelector('#sc-workspace-notes'));

    const auth = await chrome.runtime.sendMessage({ type: 'GET_AUTH_STATUS' });
    if (auth?.authenticated) await reload();
    renderTimer();
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'WORKSPACE_UPDATED') void reload(message.area);
    if (message.type === 'AUTH_CHANGED' && message.authenticated) void reload();
  });

  globalScope.ScholarCalWorkspace = Object.freeze({ mount, reload, parseCalendarTarget: model?.parseCalendarTarget });
})(globalThis);
