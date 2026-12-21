/**
 * ScholarCal Browser Extension — Service Worker (background.js)
 *
 * Responsibilities:
 * 1. Auth token management (storage, refresh)
 * 2. Event fetching + caching from /api/unified/events
 * 3. Message routing between content scripts and side panel
 * 4. API proxy for content scripts (avoids CORS)
 */

import {
  handleWorkspaceMessage,
  registerRecorderLifecycle,
  responsePayload,
} from './background/workspace-api.js';
import {
  normalizeScholarCalBase,
  normalizeSupabaseOrigin,
  scholarCalApiUrl,
  scholarCalConnectionError,
  supabaseRefreshUrl,
} from './background/config.js';
import {
  PRIVACY_CONSENT_STORAGE_KEY,
  PRIVACY_CONSENT_VERSION,
  PRIVACY_POLICY_URL,
  canHandleWithoutPrivacyConsent,
  createPrivacyConsentRecord,
  hasCurrentPrivacyConsent,
  isTrustedExtensionPage,
  privacyConsentRequiredResponse,
} from './background/consent.js';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

// Bare scholarcal.com is intentionally valid and normalizes to the canonical
// HTTPS origin. For local development, use http://localhost:3001 instead.
const SCHOLARCAL_BASE_INPUT = 'scholarcal.com';
const SCHOLARCAL_BASE = normalizeScholarCalBase(SCHOLARCAL_BASE_INPUT);

const EVENTS_POLL_INTERVAL_MINUTES = 5;
const EVENTS_CACHE_KEY = 'scholarcal_events_cache';
const AUTH_TOKEN_KEY = 'scholarcal_auth_token';
const REFRESH_TOKEN_KEY = 'scholarcal_refresh_token';
const USER_KEY = 'scholarcal_user';
const SUPABASE_URL_KEY = 'supabase_url';

// ---------------------------------------------------------------------------
// Privacy consent
// ---------------------------------------------------------------------------

async function hasGrantedPrivacyConsent() {
  const stored = await chrome.storage.local.get(PRIVACY_CONSENT_STORAGE_KEY);
  return hasCurrentPrivacyConsent(stored[PRIVACY_CONSENT_STORAGE_KEY]);
}

function privacyConsentError() {
  const error = new Error(privacyConsentRequiredResponse().error);
  error.code = 'PRIVACY_CONSENT_REQUIRED';
  return error;
}

async function grantPrivacyConsent() {
  const record = createPrivacyConsentRecord();
  await chrome.storage.local.set({ [PRIVACY_CONSENT_STORAGE_KEY]: record });
  broadcastMessage({
    type: 'CONSENT_CHANGED',
    consented: true,
    consentVersion: PRIVACY_CONSENT_VERSION,
  });
  return record;
}

async function resumeAfterPrivacyConsent() {
  if (!(await isAuthenticated())) return;
  chrome.alarms.create('scholarcal-events-poll', {
    periodInMinutes: EVENTS_POLL_INTERVAL_MINUTES,
  });
  await fetchAndCacheEvents();
}

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------

async function getAuthToken() {
  const result = await chrome.storage.session.get(AUTH_TOKEN_KEY);
  return result[AUTH_TOKEN_KEY] || null;
}

async function getRefreshToken() {
  const persisted = await chrome.storage.local.get(REFRESH_TOKEN_KEY);
  if (persisted[REFRESH_TOKEN_KEY]) return persisted[REFRESH_TOKEN_KEY];

  // Migrate development installs that stored the refresh credential in
  // session storage before persistent sign-in was supported.
  const legacy = await chrome.storage.session.get(REFRESH_TOKEN_KEY);
  if (!legacy[REFRESH_TOKEN_KEY]) return null;
  await chrome.storage.local.set({ [REFRESH_TOKEN_KEY]: legacy[REFRESH_TOKEN_KEY] });
  await chrome.storage.session.remove(REFRESH_TOKEN_KEY);
  return legacy[REFRESH_TOKEN_KEY];
}

async function setAuthTokens(accessToken, refreshToken, user) {
  await Promise.all([
    chrome.storage.session.set({
      [AUTH_TOKEN_KEY]: accessToken,
      [USER_KEY]: user || null,
    }),
    chrome.storage.local.set({ [REFRESH_TOKEN_KEY]: refreshToken }),
  ]);
}

async function clearAuth() {
  await Promise.all([
    chrome.storage.session.remove([AUTH_TOKEN_KEY, REFRESH_TOKEN_KEY, USER_KEY]),
    chrome.storage.local.remove([REFRESH_TOKEN_KEY, EVENTS_CACHE_KEY, 'scholarcal_notes_draft_v1']),
  ]);
}

async function getUser() {
  const result = await chrome.storage.session.get(USER_KEY);
  return result[USER_KEY] || null;
}

async function isAuthenticated() {
  if (!(await hasGrantedPrivacyConsent())) return false;
  const token = await getAuthToken();
  if (token) return true;
  return refreshAccessToken();
}

/**
 * Attempt to refresh the access token using the stored refresh token.
 * Uses the Supabase GoTrue /token?grant_type=refresh_token endpoint.
 */
async function refreshAccessToken() {
  if (!(await hasGrantedPrivacyConsent())) return false;
  const refreshToken = await getRefreshToken();
  if (!refreshToken) return false;
  const config = await chrome.storage.local.get(SUPABASE_URL_KEY);
  let refreshUrl;
  try {
    refreshUrl = supabaseRefreshUrl(config[SUPABASE_URL_KEY]);
  } catch {
    await clearAuth();
    return false;
  }
  const anonKey = await getSupabaseAnonKey();
  if (!anonKey) return false;

  try {
    const response = await fetch(refreshUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: anonKey },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });

    if (!response.ok) {
      await clearAuth();
      return false;
    }

    const data = await response.json();
    await setAuthTokens(data.access_token, data.refresh_token, data.user);
    return true;
  } catch (err) {
    console.error('[ScholarCal] Token refresh failed:', err);
    return false;
  }
}

/**
 * Get the Supabase anon key. In production this would come from the extension's
 * config; for development we store it alongside the auth tokens.
 */
async function getSupabaseAnonKey() {
  const result = await chrome.storage.local.get('supabase_anon_key');
  return result.supabase_anon_key || null;
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

/**
 * Make an authenticated fetch to the ScholarCal backend.
 * Automatically retries once with a refreshed token on 401.
 */
async function apiFetch(path, options = {}) {
  if (!(await hasGrantedPrivacyConsent())) throw privacyConsentError();
  const token = await getAuthToken();
  if (!token) throw new Error('Not authenticated');

  const url = scholarCalApiUrl(SCHOLARCAL_BASE, path);
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  // FormData supplies its own multipart boundary. Forcing JSON here makes
  // recorded audio unreadable by request.formData() on the backend.
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response;
  try {
    response = await fetch(url, { ...options, headers });
  } catch (error) {
    throw scholarCalConnectionError(error, SCHOLARCAL_BASE);
  }

  // If 401, try refreshing the token once
  if (response.status === 401) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      const newToken = await getAuthToken();
      headers.set('Authorization', `Bearer ${newToken}`);
      try {
        response = await fetch(url, { ...options, headers });
      } catch (error) {
        throw scholarCalConnectionError(error, SCHOLARCAL_BASE);
      }
    }
  }

  return response;
}

registerRecorderLifecycle(chrome, apiFetch);

// Content scripts do not need direct storage access. Keep the persistent
// refresh credential and cached workspace data limited to trusted extension
// contexts (service worker, popup, and side panel).
if (chrome.storage.local.setAccessLevel) {
  chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch((error) => {
    console.warn('[ScholarCal] Could not restrict extension storage access:', error);
  });
}

// ---------------------------------------------------------------------------
// Event fetching + caching
// ---------------------------------------------------------------------------

async function fetchAndCacheEvents() {
  if (!(await hasGrantedPrivacyConsent())) return null;
  if (!(await isAuthenticated())) return null;

  try {
    const now = new Date();
    // Fetch events for a 30-day window centered around today
    const start = new Date(now);
    start.setDate(start.getDate() - 7);
    const end = new Date(now);
    end.setDate(end.getDate() + 23);

    const startISO = start.toISOString();
    const endISO = end.toISOString();

    const response = await apiFetch(
      `/api/unified/events?start=${encodeURIComponent(startISO)}&end=${encodeURIComponent(endISO)}`
    );

    if (!response.ok) {
      // Best-effort poll with a cache fallback: a 5xx during a deploy is
      // routine, so keep it off the chrome://extensions error list.
      console.warn('[ScholarCal] Event fetch failed:', response.status);
      return null;
    }

    const data = await response.json();
    const events = data.events || data || [];

    try {
      await chrome.storage.local.set({
        [EVENTS_CACHE_KEY]: {
          events,
          fetchedAt: Date.now(),
          window: { start: startISO, end: endISO },
        },
      });
    } catch (cacheErr) {
      console.warn('[ScholarCal] Event cache write failed:', cacheErr);
    }

    // Notify all content scripts and side panel that events were updated.
    // Best-effort only: the fetch succeeded even if a listener is unavailable.
    try {
      broadcastMessage({ type: 'EVENTS_UPDATED', events });
    } catch (broadcastErr) {
      console.warn('[ScholarCal] Event update broadcast failed:', broadcastErr);
    }

    return events;
  } catch (err) {
    // Connection loss (laptop asleep, mid-deploy) is expected for a periodic
    // poll; the cached events keep serving until the next successful fetch.
    console.warn('[ScholarCal] Event fetch skipped:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function getCachedEvents() {
  const result = await chrome.storage.local.get(EVENTS_CACHE_KEY);
  return result[EVENTS_CACHE_KEY] || null;
}

// ---------------------------------------------------------------------------
// Message broadcasting
// ---------------------------------------------------------------------------

function broadcastMessage(message) {
  // Send to all tabs with content scripts
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id) {
        try {
          const result = chrome.tabs.sendMessage(tab.id, message);
          if (result && typeof result.catch === 'function') {
            result.catch(() => {
              // Tab might not have the content script — ignore
            });
          }
        } catch {
          // Tab might not have the content script — ignore
        }
      }
    }
  });

  // Send to side panel runtime (if open)
  try {
    const result = chrome.runtime.sendMessage(message);
    if (result && typeof result.catch === 'function') {
      result.catch(() => {
        // Side panel might not be open — ignore
      });
    }
  } catch {
    // Side panel might not be open — ignore
  }
}

// ---------------------------------------------------------------------------
// Message handler
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender).then(sendResponse).catch((err) => {
    sendResponse({ error: err.message });
  });
  return true; // Keep message channel open for async response
});

// Handle messages from the ScholarCal website (externally_connectable)
chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  handleExternalMessage(message, sender).then(sendResponse).catch((err) => {
    sendResponse({ error: err.message });
  });
  return true;
});

async function handleExternalMessage(message, _sender) {
  switch (message.type) {
    case 'SCHOLARCAL_AUTH': {
      if (!(await hasGrantedPrivacyConsent())) {
        return privacyConsentRequiredResponse();
      }
      // Receive auth tokens from the ScholarCal website after OAuth
      const { accessToken, refreshToken, user, supabaseAnonKey, supabaseUrl } = message;
      if (!accessToken || !refreshToken) {
        return { error: 'Missing tokens' };
      }

      let trustedSupabaseUrl;
      try {
        trustedSupabaseUrl = normalizeSupabaseOrigin(supabaseUrl);
      } catch {
        return { error: 'Invalid ScholarCal authentication configuration' };
      }

      await setAuthTokens(accessToken, refreshToken, user);
      if (supabaseAnonKey) {
        await chrome.storage.local.set({ supabase_anon_key: supabaseAnonKey });
      }
      await chrome.storage.local.set({ [SUPABASE_URL_KEY]: trustedSupabaseUrl });

      broadcastMessage({ type: 'AUTH_CHANGED', authenticated: true, user: user || null });

      // Set up polling
      chrome.alarms.create('scholarcal-events-poll', {
        periodInMinutes: EVENTS_POLL_INTERVAL_MINUTES,
      });

      // The credential handoff should respond immediately; event hydration can
      // continue in the worker and will broadcast EVENTS_UPDATED when ready.
      void fetchAndCacheEvents();

      return { success: true };
    }
    default:
      return { error: 'Unknown external message type' };
  }
}

async function handleMessage(message, _sender) {
  const messageType = typeof message?.type === 'string' ? message.type : '';

  if (messageType === 'GET_CONSENT_STATUS') {
    return {
      consented: await hasGrantedPrivacyConsent(),
      consentVersion: PRIVACY_CONSENT_VERSION,
      privacyPolicyUrl: PRIVACY_POLICY_URL,
    };
  }

  if (messageType === 'GRANT_CONSENT') {
    // Only trusted extension pages (popup/side panel) may turn an affirmative
    // button click into consent. A Canvas content script can only query status.
    if (
      !isTrustedExtensionPage(_sender, chrome.runtime.id)
      || message.accepted !== true
      || message.consentVersion !== PRIVACY_CONSENT_VERSION
    ) {
      return { error: 'Consent must be granted from the ScholarCal extension disclosure.' };
    }
    const record = await grantPrivacyConsent();
    void resumeAfterPrivacyConsent();
    return {
      success: true,
      consented: true,
      consentVersion: record.version,
    };
  }

  if (messageType === 'REVOKE_CONSENT') {
    if (!isTrustedExtensionPage(_sender, chrome.runtime.id)) {
      return { error: 'Consent can only be changed from a ScholarCal extension page.' };
    }
    await Promise.all([
      chrome.storage.local.remove(PRIVACY_CONSENT_STORAGE_KEY),
      clearAuth(),
      chrome.storage.session.remove('scholarcal_sidepanel_context'),
    ]);
    chrome.alarms.clear('scholarcal-events-poll');
    broadcastMessage({ type: 'CONSENT_CHANGED', consented: false });
    return { success: true, consented: false };
  }

  const consented = await hasGrantedPrivacyConsent();
  if (!consented) {
    if (messageType === 'GET_APP_CONFIG') return { appBase: SCHOLARCAL_BASE };
    if (messageType === 'GET_AUTH_STATUS') {
      return { authenticated: false, user: null, consentRequired: true };
    }
    if (messageType === 'SIGN_OUT') {
      await clearAuth();
      chrome.alarms.clear('scholarcal-events-poll');
      return { success: true };
    }
    if (!canHandleWithoutPrivacyConsent(messageType)) return privacyConsentRequiredResponse();
  }

  const workspaceResult = await handleWorkspaceMessage(message, _sender, {
    apiFetch,
    fetchAndCacheEvents,
    broadcastMessage,
    chromeApi: chrome,
    scholarCalBase: SCHOLARCAL_BASE,
  });
  if (workspaceResult.handled) return workspaceResult.value;

  switch (message.type) {
    // ------ Auth ------
    case 'GET_APP_CONFIG':
      return { appBase: SCHOLARCAL_BASE };

    case 'GET_AUTH_STATUS': {
      const authenticated = await isAuthenticated();
      const user = authenticated ? await getUser() : null;
      return { authenticated, user };
    }

    case 'SIGN_OUT': {
      await clearAuth();
      chrome.alarms.clear('scholarcal-events-poll');
      broadcastMessage({ type: 'AUTH_CHANGED', authenticated: false });
      return { success: true };
    }

    // ------ Events ------
    case 'GET_EVENTS': {
      const cache = await getCachedEvents();
      if (cache && Date.now() - cache.fetchedAt < EVENTS_POLL_INTERVAL_MINUTES * 60 * 1000) {
        return { events: cache.events, cached: true };
      }
      const events = await fetchAndCacheEvents();
      // A stale cache is still more useful than an empty calendar when a
      // provider or deployment has a brief outage. The next poll replaces it
      // once the fetch succeeds.
      return { events: events || cache?.events || [], cached: !events && Boolean(cache) };
    }

    case 'REFRESH_EVENTS': {
      const events = await fetchAndCacheEvents();
      return { events: events || [] };
    }

    // ------ API Proxy ------
    case 'API_FETCH': {
      const { path, method = 'GET', body } = message;
      const options = { method };
      if (body) options.body = JSON.stringify(body);
      const response = await apiFetch(path, options);
      return responsePayload(response);
    }

    // ------ AI Assistant ------
    case 'SCHEDULE_EVENT': {
      const { userMessage, history = [] } = message;
      const response = await apiFetch('/api/assistant/schedule', {
        method: 'POST',
        body: JSON.stringify({ message: userMessage, history }),
      });
      return responsePayload(response);
    }

    case 'CONFIRM_EVENT': {
      const { intent } = message;
      const response = await apiFetch('/api/assistant/confirm', {
        method: 'POST',
        body: JSON.stringify({ intent }),
      });
      const result = await responsePayload(response);

      // Refresh events after confirming
      if (response.ok) {
        await fetchAndCacheEvents();
      }

      return result;
    }

    // ------ Canvas Quick Action ------
    case 'QUICK_STUDY_PLAN': {
      // Pre-fills a study plan request from a Canvas assignment
      const { assignmentTitle, dueDate, courseName } = message;
      const prompt = `Schedule study time for "${assignmentTitle}"${courseName ? ` in ${courseName}` : ''}${dueDate ? ` due ${dueDate}` : ''}`;
      const response = await apiFetch('/api/assistant/schedule', {
        method: 'POST',
        body: JSON.stringify({ message: prompt, history: [] }),
      });
      return responsePayload(response);
    }

    default:
      return { error: `Unknown message type: ${message.type}` };
  }
}

// ---------------------------------------------------------------------------
// Alarms
// ---------------------------------------------------------------------------

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'scholarcal-events-poll' && await hasGrantedPrivacyConsent()) {
    await fetchAndCacheEvents();
  }
});

// ---------------------------------------------------------------------------
// Install / startup
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(async () => {
  // Set up side panel behavior: open on action click
  if (chrome.sidePanel?.setPanelBehavior) {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  }

  const consented = await hasGrantedPrivacyConsent();
  if (!consented) {
    chrome.alarms.clear('scholarcal-events-poll');
    return;
  }

  // If already authenticated, start polling
  if (await isAuthenticated()) {
    chrome.alarms.create('scholarcal-events-poll', {
      periodInMinutes: EVENTS_POLL_INTERVAL_MINUTES,
    });
    await fetchAndCacheEvents();
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const consented = await hasGrantedPrivacyConsent();
  if (!consented) {
    chrome.alarms.clear('scholarcal-events-poll');
    return;
  }

  if (await isAuthenticated()) {
    chrome.alarms.create('scholarcal-events-poll', {
      periodInMinutes: EVENTS_POLL_INTERVAL_MINUTES,
    });
    await fetchAndCacheEvents();
  }
});
