const PROVIDER_SYNC_PATHS = Object.freeze({
  google: '/api/integrations/google/sync',
  microsoft: '/api/integrations/microsoft/sync',
  canvas: '/api/integrations/canvas/sync',
});

const SAFE_APP_ROOTS = new Set(['dashboard', 'study', 'meetings', 'notes', 'settings', 'contacts', 'help']);
const UPGRADE_FEATURES = new Set([
  'ai_scheduling',
  'notes_created',
  'meetings_recorded',
  'meetings_transcription',
]);
const UPGRADE_ATTRIBUTION_FEATURES = Object.freeze({
  notes_created: 'notes_created',
  meetings_recorded: 'meetings_recorded',
  meetings_transcription: 'meeting_transcription_minutes',
  ai_scheduling: 'ai_scheduling',
});
const MEETING_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_AUDIO_BYTES = 16 * 1024 * 1024;
const MAX_AUDIO_BASE64_LENGTH = Math.ceil(MAX_AUDIO_BYTES / 3) * 4;
const AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/webm;codecs=opus',
  'audio/ogg',
  'audio/ogg;codecs=opus',
  'audio/mp4',
  'audio/mpeg',
]);

function responseError(status) {
  if (status === 401) return 'Your ScholarCal sign-in has expired. Sign out, then sign in again.';
  if (status === 403) return 'This ScholarCal account is not allowed to perform that action.';
  if (status === 404) return 'This ScholarCal deployment does not include the requested extension API yet. Deploy the latest server, then reload the extension.';
  if (status === 429) return 'ScholarCal received too many requests. Wait a moment, then try again.';
  if (status >= 500) return 'ScholarCal is temporarily unavailable. Check the server deployment, then try again.';
  return `ScholarCal could not complete this request (HTTP ${status}).`;
}

export async function responsePayload(response) {
  const parsed = await response.json().catch(() => ({}));
  const data = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  if (!response.ok && (typeof data.error !== 'string' || !data.error.trim())) {
    data.error = responseError(response.status);
  }
  return { status: response.status, data };
}

function upgradePath(rawFeature) {
  if (typeof rawFeature !== 'string' || !UPGRADE_FEATURES.has(rawFeature)) return null;
  return `/pricing?${new URLSearchParams({
    source: 'extension',
    feature: UPGRADE_ATTRIBUTION_FEATURES[rawFeature],
  }).toString()}`;
}

function safeAppPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.startsWith('/') || rawPath.startsWith('//')) return null;
  let parsed;
  try {
    parsed = new URL(rawPath, 'https://scholarcal.invalid');
  } catch {
    return null;
  }
  if (parsed.origin !== 'https://scholarcal.invalid') return null;
  const root = parsed.pathname.split('/').filter(Boolean)[0] || '';
  if (!SAFE_APP_ROOTS.has(root)) return null;
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

function serializableContext(context) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return null;
  try {
    const serialized = JSON.stringify(context);
    if (serialized.length > 10_000) return null;
    return JSON.parse(serialized);
  } catch {
    return null;
  }
}

function decodeAudioBase64(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_AUDIO_BASE64_LENGTH) return null;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 === 1) return null;
  try {
    const binary = atob(value);
    if (binary.length === 0 || binary.length > MAX_AUDIO_BYTES) return null;
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes.buffer;
  } catch {
    return null;
  }
}

function audioBufferFromMessage(audio, audioBase64) {
  if (audio instanceof ArrayBuffer) return audio;
  if (ArrayBuffer.isView(audio)) {
    return audio.buffer.slice(audio.byteOffset, audio.byteOffset + audio.byteLength);
  }
  return decodeAudioBase64(audioBase64);
}

function audioExtension(mimeType) {
  if (mimeType.startsWith('audio/ogg')) return 'ogg';
  if (mimeType === 'audio/mp4') return 'm4a';
  if (mimeType === 'audio/mpeg') return 'mp3';
  return 'webm';
}

async function uploadMeetingAudio(message, apiFetch) {
  if (!MEETING_ID_PATTERN.test(String(message.meetingId || ''))) {
    return { status: 400, data: { error: 'Invalid meeting id' } };
  }

  const audio = audioBufferFromMessage(message.audio, message.audioBase64);
  if (!audio || audio.byteLength === 0 || audio.byteLength > MAX_AUDIO_BYTES) {
    return { status: 400, data: { error: `Audio segment must be between 1 byte and ${MAX_AUDIO_BYTES} bytes` } };
  }

  const mimeType = typeof message.mimeType === 'string' ? message.mimeType.toLowerCase() : 'audio/webm';
  if (!AUDIO_MIME_TYPES.has(mimeType)) {
    return { status: 400, data: { error: 'Unsupported audio type' } };
  }

  const segmentIndex = Number(message.segmentIndex);
  if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex > 100_000) {
    return { status: 400, data: { error: 'Invalid segment index' } };
  }

  const form = new FormData();
  form.set(
    'audio',
    new Blob([audio], { type: mimeType }),
    `segment-${segmentIndex}.${audioExtension(mimeType)}`,
  );
  form.set('segment_index', String(segmentIndex));
  form.set('completed', message.completed === true ? 'true' : 'false');
  if (Number.isFinite(Number(message.startedAtMs))) form.set('started_at_ms', String(Math.max(0, Number(message.startedAtMs))));
  if (Number.isFinite(Number(message.endedAtMs))) form.set('ended_at_ms', String(Math.max(0, Number(message.endedAtMs))));

  const response = await apiFetch(`/api/meetings/${message.meetingId}/audio`, {
    method: 'POST',
    body: form,
  });
  return responsePayload(response);
}

/** Handle portable-workspace messages without coupling them to panel markup. */
export async function handleWorkspaceMessage(message, sender, dependencies) {
  const {
    apiFetch,
    fetchAndCacheEvents,
    broadcastMessage,
    chromeApi,
    scholarCalBase,
  } = dependencies;

  switch (message.type) {
    case 'GET_CONNECTED_CALENDARS': {
      const [statusResponse, calendarsResponse] = await Promise.all([
        apiFetch('/api/integrations/status'),
        apiFetch('/api/unified/calendars'),
      ]);
      const status = await responsePayload(statusResponse);
      const calendars = await responsePayload(calendarsResponse);
      return {
        handled: true,
        value: {
          status: statusResponse.ok && calendarsResponse.ok ? 200 : Math.max(status.status, calendars.status),
          data: {
            connections: status.data.connections || [],
            calendars: calendars.data.calendars || [],
            ...(status.data.error || calendars.data.error
              ? { error: status.data.error || calendars.data.error }
              : {}),
          },
        },
      };
    }

    case 'SYNC_CALENDAR_PROVIDER': {
      const path = PROVIDER_SYNC_PATHS[message.provider];
      if (!path) return { handled: true, value: { status: 400, data: { error: 'Unsupported provider' } } };
      const response = await apiFetch(path, { method: 'POST' });
      const result = await responsePayload(response);
      if (response.ok) {
        await fetchAndCacheEvents();
        broadcastMessage({ type: 'WORKSPACE_UPDATED', area: 'calendars' });
      }
      return { handled: true, value: result };
    }

    case 'SET_CALENDAR_SYNC_ENABLED': {
      if (typeof message.calendarId !== 'string' || typeof message.syncEnabled !== 'boolean') {
        return { handled: true, value: { status: 400, data: { error: 'Calendar id and sync state are required' } } };
      }
      const response = await apiFetch(`/api/integrations/calendars/${encodeURIComponent(message.calendarId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ sync_enabled: message.syncEnabled }),
      });
      const result = await responsePayload(response);
      if (response.ok) {
        await fetchAndCacheEvents();
        broadcastMessage({ type: 'WORKSPACE_UPDATED', area: 'calendars' });
      }
      return { handled: true, value: result };
    }

    case 'CREATE_WORKSPACE_EVENT': {
      const event = message.event && typeof message.event === 'object' ? message.event : {};
      const target = message.target && typeof message.target === 'object' ? message.target : { kind: 'local' };
      const external = target.kind === 'external';
      const shared = target.kind === 'shared';
      if ((external || shared) && typeof target.calendarId !== 'string') {
        return { handled: true, value: { status: 400, data: { error: 'Target calendar is required' } } };
      }
      const response = await apiFetch('/api/events', {
        method: 'POST',
        body: JSON.stringify({
          command_id: crypto.randomUUID(),
          title: event.title,
          start_time: event.start_time,
          end_time: event.end_time,
          description: event.description ?? null,
          location: event.location ?? null,
          all_day: event.all_day === true,
          attendees: Array.isArray(event.attendees) ? event.attendees : [],
          addMeet: event.addMeet === true,
          addTeams: event.addTeams === true,
          addZoom: event.addZoom === true,
          ...(shared ? { shared_calendar_id: target.calendarId } : {}),
          ...(external ? { target_calendar_ids: [target.calendarId] } : {}),
        }),
      });
      const result = await responsePayload(response);
      if (response.ok) {
        await fetchAndCacheEvents();
        broadcastMessage({ type: 'WORKSPACE_UPDATED', area: 'calendars' });
      }
      return { handled: true, value: result };
    }

    case 'GET_EXTENSION_CREATE_OPTIONS': {
      const [connectedResponse, sharedResponse, contactsResponse] = await Promise.all([
        handleWorkspaceMessage({ type: 'GET_CONNECTED_CALENDARS' }, sender, dependencies),
        apiFetch('/api/calendars'),
        apiFetch('/api/contacts?limit=100'),
      ]);
      const [shared, contacts] = await Promise.all([responsePayload(sharedResponse), responsePayload(contactsResponse)]);
      const connected = connectedResponse.value || { status: 500, data: {} };
      return { handled: true, value: {
        status: connected.status === 200 && sharedResponse.ok && contactsResponse.ok ? 200 : Math.max(connected.status || 500, shared.status, contacts.status),
        data: { ...connected.data, sharedCalendars: shared.data.calendars || [], contacts: contacts.data.contacts || [], error: connected.data?.error || shared.data.error || contacts.data.error },
      } };
    }

    case 'GET_EXTENSION_INBOX': {
      const [notificationsResponse, requestsResponse, contactRequestsResponse] = await Promise.all([
        apiFetch('/api/notifications/in-app'), apiFetch('/api/requests'), apiFetch('/api/contacts/requests?direction=incoming&status=pending'),
      ]);
      const [notifications, requests, contactRequests] = await Promise.all([responsePayload(notificationsResponse), responsePayload(requestsResponse), responsePayload(contactRequestsResponse)]);
      return { handled: true, value: {
        status: notificationsResponse.ok && requestsResponse.ok && contactRequestsResponse.ok ? 200 : Math.max(notifications.status, requests.status, contactRequests.status),
        data: { notifications: notifications.data.notifications || [], requests: requests.data.requests || [], contactRequests: contactRequests.data.requests || [], error: notifications.data.error || requests.data.error || contactRequests.data.error },
      } };
    }

    case 'UPDATE_NOTE': {
      if (typeof message.noteId !== 'string' || !message.noteId) return { handled: true, value: { status: 400, data: { error: 'Note id is required' } } };
      const response = await apiFetch(`/api/notes/${encodeURIComponent(message.noteId)}`, { method: 'PATCH', body: JSON.stringify(message.note || {}) });
      const result = await responsePayload(response);
      if (response.ok) broadcastMessage({ type: 'WORKSPACE_UPDATED', area: 'notes' });
      return { handled: true, value: result };
    }

    case 'GET_STUDY_WORKSPACE': {
      const [coursesResponse, sessionsResponse, reportResponse] = await Promise.all([
        apiFetch('/api/study/courses'),
        apiFetch('/api/study/sessions?limit=12'),
        apiFetch('/api/study/report?window=30d'),
      ]);
      const [courses, sessions, report] = await Promise.all([
        responsePayload(coursesResponse),
        responsePayload(sessionsResponse),
        responsePayload(reportResponse),
      ]);
      const ok = coursesResponse.ok && sessionsResponse.ok && reportResponse.ok;
      return {
        handled: true,
        value: {
          status: ok ? 200 : Math.max(courses.status, sessions.status, report.status),
          data: {
            courses: courses.data.courses || [],
            sessions: sessions.data.sessions || [],
            report: report.data.report || null,
            streak: report.data.streak || 0,
            trend: report.data.trend || [],
            ...(ok ? {} : { error: courses.data.error || sessions.data.error || report.data.error || 'Study tracker unavailable' }),
          },
        },
      };
    }

    case 'CREATE_STUDY_COURSE': {
      const response = await apiFetch('/api/study/courses', {
        method: 'POST',
        body: JSON.stringify(message.course || {}),
      });
      const result = await responsePayload(response);
      if (response.ok) broadcastMessage({ type: 'WORKSPACE_UPDATED', area: 'study' });
      return { handled: true, value: result };
    }

    case 'LOG_STUDY_SESSION': {
      const response = await apiFetch('/api/study/sessions', {
        method: 'POST',
        body: JSON.stringify(message.session || {}),
      });
      const result = await responsePayload(response);
      if (response.ok) broadcastMessage({ type: 'WORKSPACE_UPDATED', area: 'study' });
      return { handled: true, value: result };
    }

    case 'GET_NOTES_WORKSPACE': {
      const page = Number(message.page ?? 1);
      if (!Number.isInteger(page) || page < 1 || page > 100000) {
        return { handled: true, value: { status: 400, data: { error: 'Invalid notes page' } } };
      }
      const response = await apiFetch(`/api/notes?page=${page}&limit=50`);
      return { handled: true, value: await responsePayload(response) };
    }

    case 'CREATE_NOTE': {
      const response = await apiFetch('/api/notes', {
        method: 'POST',
        body: JSON.stringify(message.note || {}),
      });
      const result = await responsePayload(response);
      if (response.ok) broadcastMessage({ type: 'WORKSPACE_UPDATED', area: 'notes' });
      return { handled: true, value: result };
    }

    case 'IMPORT_NOTE': {
      const response = await apiFetch('/api/notes/import', {
        method: 'POST',
        body: JSON.stringify(message.note || {}),
      });
      const result = await responsePayload(response);
      if (response.ok) broadcastMessage({ type: 'WORKSPACE_UPDATED', area: 'notes' });
      return { handled: true, value: result };
    }

    case 'OPEN_SIDE_PANEL': {
      const tabId = sender?.tab?.id;
      if (!Number.isInteger(tabId) || !chromeApi.sidePanel?.open) {
        return { handled: true, value: { error: 'Side panel is unavailable for this tab' } };
      }
      const context = serializableContext(message.context);
      // Invoke open in the original message task so Chrome retains the Canvas
      // click's transient user activation. Persist context concurrently.
      const openPanel = chromeApi.sidePanel.open({ tabId });
      const storeContext = context
        ? chromeApi.storage.session.set({ scholarcal_sidepanel_context: context })
        : Promise.resolve();
      await Promise.all([openPanel, storeContext]);
      if (context) broadcastMessage({ type: 'SIDE_PANEL_CONTEXT_UPDATED', context });
      return { handled: true, value: { success: true } };
    }

    case 'UPDATE_SIDE_PANEL_CONTEXT': {
      const context = serializableContext(message.context);
      if (!context) {
        return { handled: true, value: { error: 'Side-panel context is invalid' } };
      }
      // The panel was already opened by the originating user gesture. Persist
      // and broadcast follow-up state without calling sidePanel.open() again.
      await chromeApi.storage.session.set({ scholarcal_sidepanel_context: context });
      broadcastMessage({ type: 'SIDE_PANEL_CONTEXT_UPDATED', context });
      return { handled: true, value: { success: true } };
    }

    case 'GET_SIDE_PANEL_CONTEXT': {
      const stored = await chromeApi.storage.session.get('scholarcal_sidepanel_context');
      const context = stored.scholarcal_sidepanel_context || null;
      if (context) await chromeApi.storage.session.remove('scholarcal_sidepanel_context');
      return { handled: true, value: { context } };
    }

    case 'OPEN_SCHOLARCAL_PAGE': {
      const path = safeAppPath(message.path);
      if (!path) return { handled: true, value: { error: 'Path is not allowed' } };
      await chromeApi.tabs.create({ url: new URL(path, scholarCalBase).toString() });
      return { handled: true, value: { success: true } };
    }

    case 'OPEN_UPGRADE_PAGE': {
      const path = upgradePath(message.feature);
      if (!path) return { handled: true, value: { error: 'Upgrade feature is not allowed' } };
      await chromeApi.tabs.create({ url: new URL(path, scholarCalBase).toString() });
      return { handled: true, value: { success: true } };
    }

    case 'UPLOAD_MEETING_AUDIO':
      return { handled: true, value: await uploadMeetingAudio(message, apiFetch) };

    default:
      return { handled: false };
  }
}

export const workspaceApiTestUtils = Object.freeze({
  responseError,
  responsePayload,
  safeAppPath,
  upgradePath,
  serializableContext,
  audioBufferFromMessage,
  decodeAudioBase64,
  MAX_AUDIO_BYTES,
  MAX_AUDIO_BASE64_LENGTH,
});

/**
 * Keep server recording state from being orphaned when a side panel closes.
 * The recorder marks a clean finish before disconnecting; any other disconnect
 * triggers an authenticated best-effort stop.
 */
export function registerRecorderLifecycle(chromeApi, apiFetch) {
  chromeApi.runtime.onConnect.addListener((port) => {
    if (port.name !== 'scholarcal-recorder') return;
    let activeMeetingId = null;
    let finished = false;

    port.onMessage.addListener((message) => {
      if (message?.type === 'SESSION_STARTED' && MEETING_ID_PATTERN.test(String(message.meetingId || ''))) {
        activeMeetingId = message.meetingId;
        finished = false;
      }
      if (message?.type === 'SESSION_STOPPED' || message?.type === 'SESSION_FINISHED') {
        finished = true;
        activeMeetingId = null;
      }
    });

    port.onDisconnect.addListener(() => {
      if (!activeMeetingId || finished) return;
      const meetingId = activeMeetingId;
      activeMeetingId = null;
      void apiFetch(`/api/meetings/${meetingId}/stop`, {
        method: 'POST',
        body: JSON.stringify({
          finalize: true,
          generate_summary: true,
          generate_recommendations: true,
          client_will_process: false,
        }),
      }).catch((error) => {
        console.warn('[ScholarCal] Could not stop orphaned recorder session:', error);
      });
    });
  });
}
