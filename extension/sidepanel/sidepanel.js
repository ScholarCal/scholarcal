/**
 * ScholarCal Extension — Side Panel Logic
 *
 * Handles tab switching, event rendering, AI chat, and quick-add form.
 * Communicates with the service worker via chrome.runtime.sendMessage.
 */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let allEvents = [];
let chatHistory = [];
let pendingProposal = null;
let isBusy = false;
let lastWorkspaceContextSignature = null;
let activeCanvasAssignmentRequestId = null;
let canvasAssignmentTypingElement = null;
let currentConsentVersion = null;
let featuresInitialized = false;
let extensionContacts = [];
let extensionInbox = null;

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function init() {
  const consent = await chrome.runtime.sendMessage({ type: 'GET_CONSENT_STATUS' });
  currentConsentVersion = consent?.consentVersion ?? null;
  if (!consent?.consented) {
    showConsentRequired();
    return;
  }

  const response = await chrome.runtime.sendMessage({ type: 'GET_AUTH_STATUS' });

  if (response?.authenticated) {
    initializeFeatures();
    showMainContent();
    await Promise.all([loadEvents(), loadCalendarTargets(), loadExtensionInbox()]);
    await loadWorkspaceContext();
    await showSetupGuideIfNeeded();
  } else {
    showAuthRequired();
  }
}

function initializeFeatures() {
  if (featuresInitialized) return;
  featuresInitialized = true;
  globalThis.ScholarCalNotesWorkspace?.mount($('#notes-root'));
  globalThis.ScholarCalRecorder?.init();
}

function showConsentRequired() {
  $('#consent-required').classList.remove('hidden');
  $('#auth-required').classList.add('hidden');
  $('#main-content').classList.add('hidden');
  $('#refresh-btn').classList.add('hidden');
}

function showAuthRequired() {
  $('#consent-required').classList.add('hidden');
  $('#auth-required').classList.remove('hidden');
  $('#main-content').classList.add('hidden');
  $('#refresh-btn').classList.add('hidden');
}

function showMainContent() {
  $('#consent-required').classList.add('hidden');
  $('#auth-required').classList.add('hidden');
  $('#main-content').classList.remove('hidden');
  $('#refresh-btn').classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// First-run calendar setup guide
// ---------------------------------------------------------------------------

async function showSetupGuideIfNeeded() {
  const guide = globalThis.ScholarCalSetupGuide;
  const root = $('#setup-guide');
  if (!guide || !root) return;

  const stored = await chrome.storage.local.get(guide.STORAGE_KEY);
  root.classList.toggle('hidden', guide.isComplete(stored[guide.STORAGE_KEY]));
}

async function completeSetupGuide() {
  const guide = globalThis.ScholarCalSetupGuide;
  if (!guide) return;

  await chrome.storage.local.set({
    [guide.STORAGE_KEY]: { version: guide.VERSION, completedAt: new Date().toISOString() },
  });
  $('#setup-guide')?.classList.add('hidden');
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function activateTab(name) {
  const tab = $(`.sp-tab[data-tab="${name}"]`);
  const panel = $(`#panel-${name}`);
  if (!tab || !panel) return;

  $$('.sp-tab').forEach((candidate) => candidate.classList.remove('sp-tab-active'));
  $$('.sp-panel').forEach((candidate) => candidate.classList.remove('sp-panel-active'));
  tab.classList.add('sp-tab-active');
  panel.classList.add('sp-panel-active');
  if (name === 'inbox') void loadExtensionInbox();
  if (name === 'friends') void loadCreateOptions();
}

function activateNotesTab() {
  activateTab('notes');
}

$$('.sp-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    if (tab.dataset.tab === 'notes') activateNotesTab();
    else activateTab(tab.dataset.tab);
  });
});

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

async function loadEvents() {
  const response = await chrome.runtime.sendMessage({ type: 'GET_EVENTS' });
  if (response?.events) {
    allEvents = response.events;
    renderEvents();
  }
}

/**
 * The Create tab owns the target select, so it must hydrate connected calendars
 * independently of the retired workspace tab. Keep the local ScholarCal
 * calendar available when the provider lookup is temporarily unavailable.
 */
async function loadCalendarTargets() {
  const select = $('#add-calendar-target');
  const model = globalThis.ScholarCalWorkspaceModel;
  if (!select || !model) return;

  const response = await chrome.runtime.sendMessage({ type: 'GET_EXTENSION_CREATE_OPTIONS' });
  if (!response || response.status < 200 || response.status >= 300) return;

  const previous = select.value;
  const workspace = model.normalizeCalendarWorkspace(response.data);
  const targets = model.calendarTargets(workspace.calendars, response.data.sharedCalendars || []);
  select.replaceChildren(...targets.map((target) => new Option(target.label, target.value)));
  if ([...select.options].some((option) => option.value === previous)) select.value = previous;
}

function participantLabel(contact) {
  return contact?.name || contact?.email || 'Unnamed contact';
}

function renderParticipants() {
  const root = $('#add-participants');
  if (!root) return;
  root.replaceChildren();
  const invitable = extensionContacts.filter((contact) => typeof contact.email === 'string' && contact.email);
  if (invitable.length === 0) {
    root.textContent = 'No contacts with an email yet. Add a friend below.';
    root.classList.add('sp-picker-empty');
    return;
  }
  root.classList.remove('sp-picker-empty');
  for (const contact of invitable) {
    const label = document.createElement('label');
    label.className = 'sp-participant-option';
    const input = document.createElement('input');
    input.type = 'checkbox'; input.value = contact.email; input.dataset.name = contact.name || '';
    const text = document.createElement('span');
    text.textContent = `${participantLabel(contact)} · ${contact.email}`;
    label.append(input, text); root.append(label);
  }
}

function renderFriends() {
  const root = $('#friends-list');
  if (!root) return;
  root.replaceChildren();
  if (extensionContacts.length === 0) { root.textContent = 'No friends yet.'; root.className = 'sp-friends-list sp-picker-empty'; return; }
  root.className = 'sp-friends-list';
  for (const contact of extensionContacts) {
    const row = document.createElement('div'); row.className = 'sp-friend-row';
    const name = document.createElement('strong'); name.textContent = participantLabel(contact);
    const email = document.createElement('span'); email.textContent = contact.email || 'No email added';
    row.append(name, email); root.append(row);
  }
}

async function loadCreateOptions() {
  const response = await chrome.runtime.sendMessage({ type: 'GET_EXTENSION_CREATE_OPTIONS' });
  if (!response || response.status < 200 || response.status >= 300) {
    $('#friends-status').textContent = response?.data?.error || 'Could not load friends and calendars.';
    return;
  }
  extensionContacts = Array.isArray(response.data?.contacts) ? response.data.contacts : [];
  const select = $('#add-calendar-target');
  const model = globalThis.ScholarCalWorkspaceModel;
  if (select && model) {
    const previous = select.value;
    const workspace = model.normalizeCalendarWorkspace(response.data);
    const targets = model.calendarTargets(workspace.calendars, response.data.sharedCalendars || []);
    select.replaceChildren(...targets.map((target) => new Option(target.label, target.value)));
    if ([...select.options].some((option) => option.value === previous)) select.value = previous;
  }
  renderParticipants(); renderFriends();
  $('#friends-status').textContent = '';
}

function requestActionPath(request, decision) {
  const ref = request?.acceptRef || {};
  if (request.kind === 'meeting' && ref.negotiationId) return { path: `/api/agent-bookings/negotiations/${encodeURIComponent(ref.negotiationId)}/respond`, body: decision === 'accept' ? { decision, candidateId: ref.candidateId } : { decision } };
  if (request.kind === 'meeting' && ref.messageId) return { path: '/api/agent/negotiate', body: { messageId: ref.messageId, decision } };
  if (ref.calendarInvitationId) return { path: `/api/shared-calendar-invitations/${encodeURIComponent(ref.calendarInvitationId)}/respond`, body: { decision } };
  if (request.kind === 'calendar_invite' && ref.calendarId) return { path: `/api/calendars/${encodeURIComponent(ref.calendarId)}/${decision === 'accept' ? 'accept' : 'decline'}`, body: {} };
  if (request.kind === 'event_invite' && ref.invitationId) return { path: `/api/calendar-invitations/${encodeURIComponent(ref.invitationId)}/${decision}`, body: {} };
  return null;
}

async function loadExtensionInbox() {
  const response = await chrome.runtime.sendMessage({ type: 'GET_EXTENSION_INBOX' });
  const status = $('#inbox-status'); const requestsRoot = $('#inbox-requests'); const notificationsRoot = $('#inbox-notifications');
  if (!requestsRoot || !notificationsRoot) return;
  requestsRoot.replaceChildren(); notificationsRoot.replaceChildren();
  if (!response || response.status < 200 || response.status >= 300) { status.textContent = response?.data?.error || 'Could not load notifications.'; return; }
  extensionInbox = response.data; status.textContent = '';
  const requests = [...(response.data.requests || []), ...(response.data.contactRequests || []).map((r) => ({ kind: 'contact_request', id: r.id, title: `${r.from_name || r.requester_name || 'Someone'} wants to connect`, subtitle: r.from_email || r.requester_email || '', from: r.from_name || r.requester_name || 'Someone' }))];
  for (const request of requests) {
    const card = document.createElement('article'); card.className = 'sp-inbox-card';
    const title = document.createElement('strong'); title.textContent = request.title || 'Invitation';
    const detail = document.createElement('p'); detail.textContent = [request.from, request.subtitle].filter(Boolean).join(' · ');
    const actions = document.createElement('div'); actions.className = 'sp-inbox-actions';
    for (const decision of ['accept', 'decline']) {
      const button = document.createElement('button'); button.type = 'button'; button.className = decision === 'accept' ? 'sp-btn sp-btn-primary' : 'sp-btn'; button.textContent = decision === 'accept' ? 'Accept' : 'Decline';
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          let path; let body;
          if (request.kind === 'contact_request') { path = `/api/contacts/requests/${encodeURIComponent(request.id)}/${decision}`; body = {}; }
          else ({ path, body } = requestActionPath(request, decision) || {});
          if (!path) throw new Error('This request is no longer available.');
          const result = await chrome.runtime.sendMessage({ type: 'API_FETCH', path, method: 'POST', body });
          if (!result || result.status < 200 || result.status >= 300) throw new Error(result?.data?.error || 'Could not save your response.');
          await Promise.all([loadExtensionInbox(), loadCreateOptions(), loadEvents()]);
        } catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not save your response.'; button.disabled = false; }
      });
      actions.append(button);
    }
    card.append(title, detail, actions); requestsRoot.append(card);
  }
  if (requests.length === 0) requestsRoot.textContent = 'No pending invitations or friend requests.';
  for (const notification of response.data.notifications || []) {
    const card = document.createElement('article'); card.className = 'sp-inbox-card';
    const title = document.createElement('strong'); title.textContent = notification.title || 'Reminder';
    const detail = document.createElement('p'); detail.textContent = notification.body || '';
    const button = document.createElement('button'); button.type = 'button'; button.className = 'sp-btn sp-btn-quiet'; button.textContent = 'Mark read';
    button.addEventListener('click', async () => { await chrome.runtime.sendMessage({ type: 'API_FETCH', path: '/api/notifications/in-app', method: 'PATCH', body: { id: notification.id, status: 'read' } }); await loadExtensionInbox(); });
    card.append(title, detail, button); notificationsRoot.append(card);
  }
  if ((response.data.notifications || []).length === 0) notificationsRoot.textContent = 'No unread reminders.';
  const total = requests.length + (response.data.notifications || []).length;
  const badge = $('#inbox-count'); badge.textContent = total > 9 ? '9+' : String(total); badge.classList.toggle('hidden', total === 0);
}

function renderEvents() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const weekEnd = new Date(today);
  weekEnd.setDate(weekEnd.getDate() + 7);

  // Today's events
  const todayEvents = allEvents
    .filter((e) => {
      const start = new Date(e.start_time);
      return start >= today && start < tomorrow;
    })
    .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));

  // Upcoming events (next 7 days, excluding today)
  const upcomingEvents = allEvents
    .filter((e) => {
      const start = new Date(e.start_time);
      return start >= tomorrow && start < weekEnd;
    })
    .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));

  // Update header
  const dayName = today.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  $('#today-label').textContent = dayName;
  $('#today-count').textContent = `${todayEvents.length} event${todayEvents.length !== 1 ? 's' : ''}`;

  // Render today's events
  const eventsList = $('#events-list');
  if (todayEvents.length === 0) {
    eventsList.innerHTML = `
      <div class="sp-empty">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"/>
          <polyline points="12 6 12 12 16 14"/>
        </svg>
        <p>No events today — enjoy the free time!</p>
      </div>
    `;
  } else {
    eventsList.innerHTML = todayEvents.map(renderEventCard).join('');
  }

  // Render upcoming events
  const upcomingList = $('#upcoming-list');
  const upcomingSection = $('#upcoming-section');
  if (upcomingEvents.length === 0) {
    upcomingSection.classList.add('hidden');
  } else {
    upcomingSection.classList.remove('hidden');
    upcomingList.innerHTML = upcomingEvents.map(renderEventCard).join('');
  }
}

function renderEventCard(event) {
  const start = new Date(event.start_time);
  const end = new Date(event.end_time);
  const color = getEventColor(event);
  const timeStr = `${formatTime(start)} – ${formatTime(end)}`;

  const provider = event.provider !== 'local' ? event.provider : '';

  // For upcoming events, show the day name too
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isToday = start >= today && start < tomorrow;
  const datePrefix = isToday ? '' : `${start.toLocaleDateString([], { weekday: 'short' })} · `;

  return `
    <div class="sp-event-card">
      <div class="sp-event-indicator" style="background: ${color}"></div>
      <div class="sp-event-content">
        <div class="sp-event-title">${escapeHtml(event.title)}</div>
        <div class="sp-event-time">${datePrefix}${timeStr}</div>
        ${provider ? `<div class="sp-event-provider">${escapeHtml(provider)}</div>` : ''}
      </div>
    </div>
  `;
}

function getEventColor(event) {
  if (typeof event.color === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(event.color)) {
    return event.color;
  }
  const colors = { local: '#4a7dff', google: '#34a853', microsoft: '#0078d4', canvas: '#e64a3b' };
  return colors[event.provider] || '#4a7dff';
}

function formatTime(date) {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text || '';
  return div.innerHTML;
}

function workspaceContextSignature(context) {
  try {
    return JSON.stringify(context);
  } catch {
    return null;
  }
}

function handleWorkspaceContext(context) {
  if (!context || typeof context !== 'object') return;
  const signature = workspaceContextSignature(context);
  if (!signature || signature === lastWorkspaceContextSignature) return;
  lastWorkspaceContextSignature = signature;

  if (context.source === 'canvas_assignment') {
    activateTab('chat');
    chatMessages.querySelector('.sp-chat-welcome')?.remove();
    const requestId = String(context.requestId || '').trim()
      || workspaceContextSignature({
        assignmentTitle: context.assignmentTitle,
        dueDate: context.dueDate,
        courseName: context.courseName,
      });
    const isNewRequest = requestId !== activeCanvasAssignmentRequestId;

    if (isNewRequest) {
      canvasAssignmentTypingElement?.remove();
      canvasAssignmentTypingElement = null;
      activeCanvasAssignmentRequestId = requestId;
      const request = context.assignmentTitle
        ? `Plan study time for ${context.assignmentTitle}`
        : 'Plan study time for this Canvas assignment';
      appendChatMessage('user', request);
    }

    if (context.status === 'loading') {
      if (!canvasAssignmentTypingElement?.isConnected) {
        canvasAssignmentTypingElement = showTyping();
      }
      return;
    }

    canvasAssignmentTypingElement?.remove();
    canvasAssignmentTypingElement = null;

    if (context.status === 'error') {
      if (renderAssistantUpgrade(context.proposalData)) return;
      appendChatMessage(
        'assistant',
        context.errorMessage || 'I could not create that study plan. Please try again.',
      );
      return;
    }

    renderAssistantPayload(context.proposalData || {
      assistant_message: 'Open the assistant and ask when you would like to study for this assignment.',
    });
    return;
  }

  if (context.source === 'canvas_calendar') {
    activateTab('events');
  }
}

async function loadWorkspaceContext(fallbackContext = null) {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_SIDE_PANEL_CONTEXT' });
    handleWorkspaceContext(response?.context || fallbackContext);
  } catch (error) {
    console.warn('[ScholarCal] Could not load side-panel context:', error);
    handleWorkspaceContext(fallbackContext);
  }
}

// ---------------------------------------------------------------------------
// AI Chat
// ---------------------------------------------------------------------------

const chatInput = $('#chat-input');
const chatSend = $('#chat-send');
const chatMessages = $('#chat-messages');

// Auto-resize textarea
chatInput.addEventListener('input', () => {
  chatSend.disabled = !chatInput.value.trim();
  chatInput.style.height = 'auto';
  chatInput.style.height = Math.min(chatInput.scrollHeight, 80) + 'px';
});

// Send on Enter (Shift+Enter for newline)
chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (chatInput.value.trim() && !isBusy) {
      sendMessage(chatInput.value.trim());
    }
  }
});

chatSend.addEventListener('click', () => {
  if (chatInput.value.trim() && !isBusy) {
    sendMessage(chatInput.value.trim());
  }
});

// Suggestion chips
$$('.sp-suggestion').forEach((btn) => {
  btn.addEventListener('click', () => {
    const msg = btn.dataset.msg;
    if (msg && !isBusy) {
      sendMessage(msg);
    }
  });
});

async function sendMessage(text) {
  if (isBusy) return;
  isBusy = true;

  // Clear welcome message on first send
  const welcome = chatMessages.querySelector('.sp-chat-welcome');
  if (welcome) welcome.remove();
  chatMessages.querySelector('[data-sc-usage-upgrade-slot]')?.remove();

  // Add user message
  appendChatMessage('user', text);
  chatInput.value = '';
  chatInput.style.height = 'auto';
  chatSend.disabled = true;

  // Show typing indicator
  const typingEl = showTyping();

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'SCHEDULE_EVENT',
      userMessage: text,
      history: chatHistory,
    });

    typingEl.remove();

    if (response?.data) {
      const data = response.data;

      // Update conversation history
      chatHistory.push({ role: 'user', content: text });

      renderAssistantPayload(data, { recordHistory: true });
    } else {
      appendChatMessage('assistant', 'Sorry, something went wrong. Please try again.');
    }
  } catch (err) {
    typingEl.remove();
    console.error('[ScholarCal Chat]', err);
    appendChatMessage('assistant', 'Connection error. Are you signed in?');
  }

  isBusy = false;
}

function appendChatMessage(role, text) {
  const div = document.createElement('div');
  div.className = `sp-chat-msg sp-chat-msg-${role}`;
  div.textContent = text;
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function showTyping() {
  const div = document.createElement('div');
  div.className = 'sp-typing';
  div.innerHTML = '<div class="sp-typing-dot"></div><div class="sp-typing-dot"></div><div class="sp-typing-dot"></div>';
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  return div;
}

function renderAssistantUpgrade(data) {
  if (!globalThis.ScholarCalUpgrade?.render || !data) return false;
  chatMessages.querySelector('[data-sc-usage-upgrade-slot]')?.remove();
  const slot = document.createElement('div');
  slot.className = 'sp-chat-upgrade-slot';
  slot.dataset.scUsageUpgradeSlot = 'true';
  chatMessages.appendChild(slot);
  const rendered = globalThis.ScholarCalUpgrade.render(slot, data, 'ai_scheduling');
  if (!rendered) {
    slot.remove();
    return false;
  }
  chatMessages.scrollTop = chatMessages.scrollHeight;
  return true;
}

function renderAssistantPayload(data, { recordHistory = false } = {}) {
  if (!data || typeof data !== 'object') {
    appendChatMessage('assistant', 'Sorry, something went wrong. Please try again.');
    return;
  }

  if (renderAssistantUpgrade(data)) {
    if (recordHistory) {
      chatHistory.push({ role: 'assistant', content: 'Weekly AI scheduling limit reached.' });
    }
    return;
  }

  if (data.stage === 'proposed' && data.intent) {
    if (recordHistory) chatHistory.push({ role: 'assistant', content: JSON.stringify(data.intent) });
    if (data.assistant_message) appendChatMessage('assistant', data.assistant_message);
    showProposalCard(data);
    return;
  }

  if (data.stage === 'proposed_multi' && Array.isArray(data.blocks)) {
    if (recordHistory) chatHistory.push({ role: 'assistant', content: JSON.stringify(data.blocks) });
    appendChatMessage('assistant', data.assistant_message || `I found ${data.blocks.length} study blocks for you. Check your ScholarCal dashboard to review them.`);
    return;
  }

  // A multi-step schedule (a train out, an activity, a train back — anything
  // needing more than one create_event) used to have no card here at all: the
  // web app renders WorkflowProgressCard for this, but the extension fell
  // through to the generic text fallback below with no way to confirm short
  // of retyping "confirm" as a chat message, which forces the model to
  // re-derive the whole step list from scratch every turn and is exactly how
  // a repeated "confirm" ends up dropping or corrupting an event.
  if ((data.stage === 'batch_proposal' || data.stage === 'workflow') && (data.workflow_id || data.workflowId)) {
    if (recordHistory) {
      chatHistory.push({
        role: 'assistant',
        content: JSON.stringify({ workflow_id: data.workflow_id || data.workflowId, status: data.status }),
      });
    }
    const settledMessage = data.assistant_message || workflowSettledMessage(data.status, data.steps || []);
    if (data.status === 'completed' || data.status === 'failed' || data.status === 'cancelled') {
      appendChatMessage('assistant', settledMessage);
      if (data.status === 'completed') void loadEvents();
      return;
    }
    if (data.assistant_message) appendChatMessage('assistant', data.assistant_message);
    showWorkflowCard(data);
    return;
  }

  if (data.stage === 'email_draft' && data.draft) {
    if (recordHistory) chatHistory.push({ role: 'assistant', content: JSON.stringify(data.draft) });
    showEmailDraft(data.draft);
    return;
  }

  const message = data.assistant_message
    || data.message
    || data.reply
    || data.error
    || 'I processed your request.';
  if (recordHistory) chatHistory.push({ role: 'assistant', content: message });
  appendChatMessage('assistant', message);
}

function proposalDateTime(event, normalized, edge) {
  const isoValue = normalized?.[`${edge}_time_iso`];
  if (typeof isoValue === 'string') {
    const parsed = new Date(isoValue);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  const timeValue = event?.[`${edge}_time`];
  if (typeof event?.date === 'string' && typeof timeValue === 'string') {
    const parsed = new Date(`${event.date}T${timeValue}`);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

function showProposalCard(proposal) {
  const intent = proposal.intent || {};
  const event = intent.event || {};
  const normalized = proposal.normalized || {};
  const card = document.createElement('div');
  card.className = 'sp-proposal-card';

  const startTime = proposalDateTime(event, normalized, 'start');
  const endTime = proposalDateTime(event, normalized, 'end');
  const title = event.title || 'Calendar change';

  let timeStr = '';
  if (startTime && endTime) {
    timeStr = `${startTime.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · ${formatTime(startTime)} – ${formatTime(endTime)}`;
  } else if (event.date) {
    timeStr = event.date;
  }

  card.innerHTML = `
    <div class="sp-proposal-title">${escapeHtml(title)}</div>
    ${timeStr ? `<div class="sp-proposal-detail">📅 ${escapeHtml(timeStr)}</div>` : ''}
    ${event.location ? `<div class="sp-proposal-detail">📍 ${escapeHtml(event.location)}</div>` : ''}
    <div class="sp-proposal-actions">
      <button class="sp-proposal-confirm">✓ Confirm</button>
      <button class="sp-proposal-cancel">Cancel</button>
    </div>
  `;

  const confirmBtn = card.querySelector('.sp-proposal-confirm');
  const cancelBtn = card.querySelector('.sp-proposal-cancel');

  confirmBtn.addEventListener('click', async () => {
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Confirming...';

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'CONFIRM_EVENT',
        intent,
      });

      if (response?.status === 200 || response?.status === 201) {
        confirmBtn.textContent = '✓ Confirmed!';
        confirmBtn.style.background = 'var(--sc-success)';
        cancelBtn.remove();
        appendChatMessage('assistant', response.data?.message || `"${title}" has been confirmed.`);
        // Refresh events
        await loadEvents();
      } else if (response?.status === 409) {
        confirmBtn.textContent = 'Conflict';
        confirmBtn.style.background = 'var(--sc-warning)';
        appendChatMessage('assistant', 'There\'s a time conflict with an existing event. Try a different time?');
      } else {
        confirmBtn.textContent = 'Error';
        confirmBtn.style.background = 'var(--sc-error)';
      }
    } catch (err) {
      confirmBtn.textContent = 'Error';
      confirmBtn.style.background = 'var(--sc-error)';
    }
  });

  cancelBtn.addEventListener('click', () => {
    card.style.opacity = '0.5';
    card.style.pointerEvents = 'none';
    appendChatMessage('assistant', 'Cancelled. What else can I help with?');
  });

  chatMessages.appendChild(card);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// ---------------------------------------------------------------------------
// Workflow / batch-proposal card — multi-step schedules ("a train out, an
// activity, a train back") that need one explicit confirmation instead of
// free-text "confirm" turns. Mirrors the web app's WorkflowProgressCard
// (src/components/chat/AIChat.tsx), backed by the same
// POST /api/assistant/workflow/{id} endpoint via the API_FETCH proxy.
// ---------------------------------------------------------------------------

const workflowPollers = new Map();

const WORKFLOW_ACTION_LABELS = {
  check_availability: 'Check availability',
  resolve_contact: 'Resolve contact',
  create_event: 'Create event',
  add_conferencing: 'Add meeting link',
  send_email: 'Send email',
  draft_email: 'Draft email',
  update_event: 'Update event',
  cancel_event: 'Cancel event',
  study_plan: 'Study plan',
  study_blocks: 'Study blocks',
  mcp_tool_call: 'Run connected tool',
  relocate_events: 'Move events',
};

function humanizeWorkflowAction(action) {
  return WORKFLOW_ACTION_LABELS[action] || action || 'Step';
}

function workflowStepStatusIcon(status) {
  switch (status) {
    case 'completed': return '✓';
    case 'running': return '…';
    case 'awaiting_confirmation': return '⏳';
    case 'awaiting_conflict_resolution': return '⚠';
    case 'failed': return '✕';
    case 'skipped': return '—';
    default: return '○';
  }
}

function workflowStepDetail(step) {
  const params = step.params || {};
  if (step.action !== 'create_event' || typeof params.title !== 'string') return null;
  const date = typeof params.date === 'string' ? params.date : '';
  const time = (typeof params.start_time === 'string' && typeof params.end_time === 'string')
    ? `${params.start_time}–${params.end_time}`
    : (params.all_day === true ? 'All day' : '');
  return [params.title, date, time].filter(Boolean).join(' · ');
}

function workflowSettledMessage(status, steps) {
  if (status === 'completed') {
    const titles = steps
      .filter((step) => step.action === 'create_event' && step.status === 'completed')
      .map((step) => (step.params && typeof step.params.title === 'string' ? step.params.title : null))
      .filter(Boolean);
    if (titles.length === 0) return 'Done — your schedule is on the calendar.';
    if (titles.length === 1) return `Done — "${titles[0]}" is on your calendar.`;
    const preview = titles.length <= 3 ? titles.join(', ') : `${titles.slice(0, 3).join(', ')}, and ${titles.length - 3} more`;
    return `Done — ${titles.length} calendar items are set: ${preview}.`;
  }
  if (status === 'failed') {
    const failedStep = steps.find((step) => step.status === 'failed');
    return `The schedule failed at "${humanizeWorkflowAction(failedStep?.action)}"${failedStep?.error ? `: ${failedStep.error}` : ''}.`;
  }
  return 'Schedule cancelled.';
}

function stopWorkflowPoll(workflowId) {
  const existing = workflowPollers.get(workflowId);
  if (existing) {
    clearInterval(existing);
    workflowPollers.delete(workflowId);
  }
}

function pollWorkflow(workflowId) {
  stopWorkflowPoll(workflowId);
  const intervalId = setInterval(async () => {
    let response;
    try {
      response = await chrome.runtime.sendMessage({
        type: 'API_FETCH',
        path: `/api/assistant/workflow/${workflowId}`,
        method: 'GET',
      });
    } catch {
      return; // transient — try again on the next tick
    }
    if (!response || response.status < 200 || response.status >= 300) return;

    const data = response.data || {};
    const status = data.workflow?.status || 'running';
    const steps = data.steps || [];

    if (status === 'awaiting_confirmation' || status === 'awaiting_conflict_resolution') {
      stopWorkflowPoll(workflowId);
      chatMessages.querySelector(`[data-sc-workflow-card="${workflowId}"]`)?.remove();
      showWorkflowCard({ stage: 'workflow', workflow_id: workflowId, status, steps, awaiting_step: data.awaitingStep || null });
      return;
    }
    if (status === 'completed' || status === 'failed' || status === 'cancelled') {
      stopWorkflowPoll(workflowId);
      chatMessages.querySelector(`[data-sc-workflow-card="${workflowId}"]`)?.remove();
      appendChatMessage('assistant', workflowSettledMessage(status, steps));
      if (status === 'completed') void loadEvents();
    }
  }, 2500);
  workflowPollers.set(workflowId, intervalId);
}

function renderWorkflowUpdate(workflowId, data) {
  const status = data.status;
  const steps = data.steps || [];
  if (status === 'completed' || status === 'failed' || status === 'cancelled') {
    appendChatMessage('assistant', workflowSettledMessage(status, steps));
    if (status === 'completed') void loadEvents();
    return;
  }
  showWorkflowCard({
    stage: 'workflow',
    workflow_id: workflowId,
    status,
    steps,
    awaiting_step: data.awaitingStep || null,
  });
}

async function handleWorkflowButtonClick(workflowId, btn, card) {
  const action = btn.dataset.action;
  const resolution = btn.dataset.resolution;

  card.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  btn.textContent = action === 'cancel' ? 'Cancelling…' : 'Working…';

  const body = { action };
  if (action === 'resolve_conflict' || action === 'confirm' || action === 'skip') {
    body.step_id = card.dataset.scAwaitingStepId || undefined;
  }
  if (action === 'resolve_conflict') {
    body.resolution = resolution;
  }

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'API_FETCH',
      path: `/api/assistant/workflow/${workflowId}`,
      method: 'POST',
      body,
    });

    if (!response || response.status < 200 || response.status >= 300) {
      appendChatMessage('assistant', response?.data?.error || 'Could not update the schedule. Please try again.');
      card.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      return;
    }

    stopWorkflowPoll(workflowId);
    card.remove();

    if (action === 'cancel') {
      appendChatMessage('assistant', 'Schedule cancelled.');
      return;
    }

    renderWorkflowUpdate(workflowId, response.data || {});
  } catch {
    appendChatMessage('assistant', 'Connection error updating the schedule. Please try again.');
    card.querySelectorAll('button').forEach((b) => { b.disabled = false; });
  }
}

function showWorkflowCard(data) {
  const workflowId = data.workflow_id || data.workflowId;
  if (!workflowId) return;

  // Only one live card per workflow — a stale one left over from a poll tick
  // must not race the fresh one for clicks.
  chatMessages.querySelector(`[data-sc-workflow-card="${workflowId}"]`)?.remove();

  const isBatchProposal = data.stage === 'batch_proposal';
  const steps = data.steps || [];
  const awaitingStep = data.awaiting_step || data.awaitingStep || null;
  const conflictInfo = awaitingStep && awaitingStep.status === 'awaiting_conflict_resolution'
    ? (awaitingStep.result || null)
    : null;
  // A step can also pause for plain approval (trust level "confirm": updating
  // an event, sending an email). Without these buttons the card offered only
  // Cancel, and the workflow could never move past that step from here.
  const awaitingApproval = !isBatchProposal && !conflictInfo && awaitingStep?.id
    && awaitingStep.status === 'awaiting_confirmation';

  const card = document.createElement('div');
  card.className = 'sp-proposal-card';
  card.dataset.scWorkflowCard = workflowId;
  if (awaitingStep?.id) card.dataset.scAwaitingStepId = awaitingStep.id;

  const stepsHtml = steps.map((step) => {
    const detail = workflowStepDetail(step);
    return `
      <div class="sp-workflow-step">
        <span class="sp-workflow-step-icon">${workflowStepStatusIcon(step.status)}</span>
        <span>${escapeHtml(humanizeWorkflowAction(step.action))}</span>
      </div>
      ${detail ? `<div class="sp-proposal-detail" style="margin-left: 18px;">${escapeHtml(detail)}</div>` : ''}
    `;
  }).join('');

  const conflictHtml = conflictInfo ? `
    <div class="sp-workflow-conflict">
      <div class="sp-proposal-detail" style="color: var(--sc-warning);">
        ⚠ Schedule conflict${Array.isArray(conflictInfo.conflicts) && conflictInfo.conflicts.length > 0
          ? `: ${escapeHtml(conflictInfo.conflicts.map((c) => `"${c.title}"`).join(', '))}`
          : ''}
      </div>
      <div class="sp-proposal-actions">
        ${conflictInfo.suggestedTime ? `<button class="sp-proposal-confirm" data-action="resolve_conflict" data-resolution="use_suggested">Use ${escapeHtml(conflictInfo.suggestedTime.display || '')}</button>` : ''}
        <button class="sp-proposal-cancel" data-action="resolve_conflict" data-resolution="force">Use this time anyway</button>
        <button class="sp-proposal-cancel" data-action="resolve_conflict" data-resolution="skip">Skip this event</button>
        <button class="sp-proposal-cancel" data-action="cancel">Cancel schedule</button>
      </div>
    </div>
  ` : `
    <div class="sp-proposal-actions">
      ${isBatchProposal ? '<button class="sp-proposal-confirm" data-action="confirm_all">✓ Confirm schedule</button>' : ''}
      ${awaitingApproval ? `<button class="sp-proposal-confirm" data-action="confirm">✓ ${escapeHtml(humanizeWorkflowAction(awaitingStep.action))}</button>` : ''}
      ${awaitingApproval ? '<button class="sp-proposal-cancel" data-action="skip">Skip this step</button>' : ''}
      <button class="sp-proposal-cancel" data-action="cancel">Cancel</button>
    </div>
  `;

  card.innerHTML = `
    <div class="sp-proposal-title">${isBatchProposal ? 'Proposed schedule' : 'Workflow'}</div>
    ${stepsHtml}
    ${conflictHtml}
  `;

  card.querySelectorAll('button[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => handleWorkflowButtonClick(workflowId, btn, card));
  });

  chatMessages.appendChild(card);
  chatMessages.scrollTop = chatMessages.scrollHeight;

  if (!isBatchProposal && !conflictInfo && data.status === 'running') {
    pollWorkflow(workflowId);
  }
}

function showEmailDraft(draft) {
  const card = document.createElement('div');
  card.className = 'sp-proposal-card';

  card.innerHTML = `
    <div class="sp-proposal-title">📧 Email Draft</div>
    ${draft.to ? `<div class="sp-proposal-detail"><strong>To:</strong> ${escapeHtml(draft.to)}</div>` : ''}
    <div class="sp-proposal-detail"><strong>Subject:</strong> ${escapeHtml(draft.subject || '')}</div>
    <div style="font-size: 11px; color: var(--sc-text-secondary); margin-top: 8px; white-space: pre-wrap; line-height: 1.5;">${escapeHtml(draft.body || '')}</div>
    <div class="sp-proposal-actions">
      <button class="sp-proposal-confirm" id="copy-email-btn">📋 Copy to Clipboard</button>
    </div>
  `;

  const copyBtn = card.querySelector('#copy-email-btn');
  copyBtn.addEventListener('click', async () => {
    const text = [
      draft.to ? `To: ${draft.to}` : '',
      `Subject: ${draft.subject || ''}`,
      '',
      draft.body || '',
    ].filter(Boolean).join('\n');

    await navigator.clipboard.writeText(text);
    copyBtn.textContent = '✓ Copied!';
    setTimeout(() => { copyBtn.textContent = '📋 Copy to Clipboard'; }, 2000);
  });

  chatMessages.appendChild(card);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// ---------------------------------------------------------------------------
// Quick Add Form
// ---------------------------------------------------------------------------

const addForm = $('#add-form');

// Default date to today
$('#add-date').valueAsDate = new Date();

addForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const submitBtn = $('#add-submit');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Adding...';

  const title = $('#add-title').value.trim();
  const date = $('#add-date').value;
  const startTime = $('#add-start').value;
  const endTime = $('#add-end').value;
  const description = $('#add-description').value.trim() || null;
  const location = $('#add-location').value.trim() || null;
  const attendees = [...document.querySelectorAll('#add-participants input:checked')]
    .map((input) => input.value).filter(Boolean);
  const conferencing = $('#add-conferencing').value;
  const target = globalThis.ScholarCalWorkspaceModel?.parseCalendarTarget(
    $('#add-calendar-target')?.value || 'local',
  ) || { kind: 'local' };

  const startISO = new Date(`${date}T${startTime}`).toISOString();
  const endISO = new Date(`${date}T${endTime}`).toISOString();

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'CREATE_WORKSPACE_EVENT',
      target,
      event: {
        title,
        start_time: startISO,
        end_time: endISO,
        description,
        location,
        attendees,
        addMeet: conferencing === 'meet',
        addTeams: conferencing === 'teams',
        addZoom: conferencing === 'zoom',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    });

    if (response?.status === 200 || response?.status === 201) {
      submitBtn.textContent = '✓ Added!';
      submitBtn.style.background = 'var(--sc-success)';

      // Reset form
      addForm.reset();
      $('#add-date').valueAsDate = new Date();
      renderParticipants();

      // Refresh events
      await loadEvents();
      await globalThis.ScholarCalWorkspace?.reload('calendars');

      setTimeout(() => {
        submitBtn.textContent = 'Add Event';
        submitBtn.style.background = '';
        submitBtn.disabled = false;
      }, 2000);
    } else {
      submitBtn.textContent = 'Error — try again';
      submitBtn.style.background = 'var(--sc-error)';
      setTimeout(() => {
        submitBtn.textContent = 'Add Event';
        submitBtn.style.background = '';
        submitBtn.disabled = false;
      }, 2000);
    }
  } catch (err) {
    console.error('[ScholarCal] Add event error:', err);
    submitBtn.textContent = 'Error';
    submitBtn.disabled = false;
  }
});

// ---------------------------------------------------------------------------
// Refresh
// ---------------------------------------------------------------------------

$('#refresh-btn').addEventListener('click', async () => {
  const btn = $('#refresh-btn');
  btn.querySelector('svg').style.animation = 'spin 0.6s linear infinite';

  await chrome.runtime.sendMessage({ type: 'REFRESH_EVENTS' });
  await Promise.all([loadEvents(), loadCalendarTargets(), loadExtensionInbox(), loadCreateOptions()]);
  await globalThis.ScholarCalWorkspace?.reload();

  btn.querySelector('svg').style.animation = '';
});

$('#inbox-refresh')?.addEventListener('click', () => { void loadExtensionInbox(); });
$('#friends-refresh')?.addEventListener('click', () => { void loadCreateOptions(); });
$('#friend-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#friend-submit'); const status = $('#friends-status');
  button.disabled = true; button.textContent = 'Adding…'; status.textContent = '';
  try {
    const result = await chrome.runtime.sendMessage({ type: 'API_FETCH', path: '/api/contacts', method: 'POST', body: {
      name: $('#friend-name').value.trim(), email: $('#friend-email').value.trim() || null,
    } });
    if (!result || result.status < 200 || result.status >= 300) throw new Error(result?.data?.error || 'Could not add friend.');
    $('#friend-form').reset();
    status.textContent = result.data?.connection_request === 'queued_if_registered'
      ? 'Friend added. Their ScholarCal connection request was sent when eligible.'
      : 'Friend added.';
    await Promise.all([loadCreateOptions(), loadExtensionInbox()]);
  } catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not add friend.'; }
  finally { button.disabled = false; button.textContent = 'Add friend'; }
});

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

$('#consent-agree-btn')?.addEventListener('click', async () => {
  const button = $('#consent-agree-btn');
  const error = $('#consent-error');
  button.disabled = true;
  button.textContent = 'Enabling…';
  error.classList.add('hidden');

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'GRANT_CONSENT',
      accepted: true,
      consentVersion: currentConsentVersion,
    });
    if (!response?.consented) throw new Error(response?.error || 'Consent could not be saved.');
    await init();
  } catch (err) {
    error.textContent = err instanceof Error ? err.message : 'Consent could not be saved.';
    error.classList.remove('hidden');
  } finally {
    button.disabled = false;
    button.textContent = 'Agree & continue';
  }
});

$('#auth-signin-btn')?.addEventListener('click', async () => {
  const extensionId = chrome.runtime.id;
  const config = await chrome.runtime.sendMessage({ type: 'GET_APP_CONFIG' });
  const base = config?.appBase || 'https://scholarcal.com';
  const returnTo = encodeURIComponent(`/auth/extension-callback?extensionId=${extensionId}`);
  chrome.tabs.create({ url: `${base}/auth/signin?returnTo=${returnTo}` });
});

$('#setup-guide-dismiss')?.addEventListener('click', () => {
  void completeSetupGuide();
});

$('#setup-guide-open-settings')?.addEventListener('click', () => {
  void chrome.runtime.sendMessage({
    type: 'OPEN_SCHOLARCAL_PAGE',
    path: '/settings?tab=integrations',
  });
  void completeSetupGuide();
});

// Listen for auth changes
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'CONSENT_CHANGED') {
    if (message.consented) {
      void init();
    } else {
      location.reload();
    }
  }
  if (message.type === 'AUTH_CHANGED') {
    if (message.authenticated) {
      initializeFeatures();
      showMainContent();
      void loadEvents();
      void loadCalendarTargets();
      void loadWorkspaceContext();
      void showSetupGuideIfNeeded();
    } else {
      location.reload();
    }
  }
  if (message.type === 'WORKSPACE_UPDATED' && message.area === 'notes') {
    const root = document.querySelector('.sc-notes-workspace');
    if (root) void globalThis.ScholarCalNotesWorkspace.reload(root);
  }
  if (message.type === 'EVENTS_UPDATED') {
    allEvents = message.events || [];
    renderEvents();
  }
  if (message.type === 'WORKSPACE_UPDATED' && message.area === 'calendars') {
    void loadCalendarTargets();
  }
  if (message.type === 'SIDE_PANEL_CONTEXT_UPDATED') {
    void loadWorkspaceContext(message.context);
  }
});

// ---------------------------------------------------------------------------
// Spin animation (reuse)
// ---------------------------------------------------------------------------
const spinStyle = document.createElement('style');
spinStyle.textContent = '@keyframes spin { to { transform: rotate(360deg); } }';
document.head.appendChild(spinStyle);

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

void init().catch((error) => {
  console.error('[ScholarCal] Could not initialize side panel:', error);
  showConsentRequired();
});
