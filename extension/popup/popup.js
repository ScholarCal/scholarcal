/**
 * ScholarCal Extension Popup — Logic
 */

const $ = (sel) => document.querySelector(sel);

const loadingState = $('#loading-state');
const consentState = $('#consent-state');
const signedoutState = $('#signedout-state');
const signedinState = $('#signedin-state');
let activeTabId = null;
let currentConsentVersion = null;
let quickNotePrefilled = false;

function showState(state) {
  loadingState.classList.add('hidden');
  consentState.classList.add('hidden');
  signedoutState.classList.add('hidden');
  signedinState.classList.add('hidden');
  state.classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function init() {
  try {
    const consent = await chrome.runtime.sendMessage({ type: 'GET_CONSENT_STATUS' });
    currentConsentVersion = consent?.consentVersion ?? null;
    if (!consent?.consented) {
      showState(consentState);
      return;
    }

    const [response, tabs] = await Promise.all([
      chrome.runtime.sendMessage({ type: 'GET_AUTH_STATUS' }),
      chrome.tabs.query({ active: true, currentWindow: true }),
    ]);
    activeTabId = Number.isInteger(tabs?.[0]?.id) ? tabs[0].id : null;

    if (response?.authenticated) {
      await showSignedIn(response.user);
      void prefillQuickNote(tabs?.[0]);
    } else {
      showState(signedoutState);
    }
  } catch (err) {
    console.error('[ScholarCal Popup] Init error:', err);
    showState(consentState);
  }
}

// ---------------------------------------------------------------------------
// First-run privacy consent
// ---------------------------------------------------------------------------

$('#consent-agree-btn').addEventListener('click', async () => {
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

async function showSignedIn(user) {
  showState(signedinState);

  if (user) {
    const name =
      user.user_metadata?.display_name ||
      user.user_metadata?.full_name ||
      user.email?.split('@')[0] ||
      'User';
    const email = user.email || '';
    const initials = name
      .split(' ')
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);

    $('#user-name').textContent = name;
    $('#user-email').textContent = email;
    $('#user-avatar').textContent = initials;
  }

  // Fetch event count for today
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_EVENTS' });
    if (response?.events) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      const todayEvents = response.events.filter((e) => {
        const start = new Date(e.start_time);
        return start >= today && start < tomorrow;
      });

      $('#event-count').textContent = todayEvents.length.toString();
    }
  } catch (err) {
    console.error('[ScholarCal Popup] Event fetch error:', err);
  }
}

// ---------------------------------------------------------------------------
// Quick note
// ---------------------------------------------------------------------------

async function prefillQuickNote(tab) {
  if (quickNotePrefilled) return;
  quickNotePrefilled = true;

  const titleInput = $('#note-title');
  const bodyInput = $('#note-body');
  if (!titleInput || !bodyInput) return;

  const pageUrl = typeof tab?.url === 'string' && /^https?:/i.test(tab.url) ? tab.url : '';
  if (tab?.title && !titleInput.value) titleInput.value = String(tab.title).slice(0, 300);

  let selection = '';
  if (pageUrl && Number.isInteger(tab?.id)) {
    try {
      // activeTab grants access to the current page for this user gesture only.
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => String(getSelection() ?? ''),
      });
      selection = String(results?.[0]?.result || '').trim().slice(0, 20000);
    } catch {
      // Restricted pages (chrome://, Web Store) cannot be read — leave blank.
    }
  }

  if (!bodyInput.value) {
    bodyInput.value = [selection, pageUrl].filter(Boolean).join('\n\n');
  }
}

function setNoteStatus(message, kind) {
  const status = $('#note-status');
  status.textContent = message;
  status.classList.remove('hidden', 'error', 'success');
  if (kind) status.classList.add(kind);
}

$('#save-note-btn').addEventListener('click', async () => {
  const button = $('#save-note-btn');
  const title = $('#note-title').value.trim();
  const body = $('#note-body').value.trim();
  if (!title && !body) {
    setNoteStatus('Add a title or some text first.', 'error');
    return;
  }

  button.disabled = true;
  button.textContent = 'Saving…';
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'CREATE_NOTE',
      note: {
        title: title || 'Untitled note',
        content_json: self.ScholarCalNoteDocument.plainTextDocument(body),
        client_mutation_id: crypto.randomUUID(),
        tags: ['extension'],
      },
    });
    if (!response || response.status < 200 || response.status >= 300) {
      const limited = response?.status === 429;
      throw new Error(limited
        ? 'Weekly note limit reached. Upgrade in ScholarCal to keep more notes.'
        : response?.data?.error || response?.error || 'The note could not be saved.');
    }
    $('#note-title').value = '';
    $('#note-body').value = '';
    setNoteStatus('Saved to your ScholarCal notes.', 'success');
  } catch (err) {
    setNoteStatus(err instanceof Error ? err.message : 'The note could not be saved.', 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'Save to ScholarCal';
  }
});

// ---------------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------------

$('#signin-btn').addEventListener('click', async () => {
  // Open ScholarCal sign-in page with extension callback parameter
  const extensionId = chrome.runtime.id;
  const config = await chrome.runtime.sendMessage({ type: 'GET_APP_CONFIG' });
  const appBase = config?.appBase || 'https://scholarcal.com';
  const returnTo = encodeURIComponent(`/auth/extension-callback?extensionId=${extensionId}`);
  const callbackUrl = `${appBase}/auth/signin?returnTo=${returnTo}`;
  chrome.tabs.create({ url: callbackUrl });
  window.close();
});

// ---------------------------------------------------------------------------
// Side panel
// ---------------------------------------------------------------------------

$('#open-sidepanel-btn').addEventListener('click', async () => {
  try {
    if (Number.isInteger(activeTabId)) {
      // Invoke open before the first await so Chrome retains the button's user
      // activation. The active tab was captured while the popup initialized.
      await chrome.sidePanel.open({ tabId: activeTabId });
    }
  } catch (err) {
    console.error('[ScholarCal Popup] Side panel error:', err);
  }
  window.close();
});

// ---------------------------------------------------------------------------
// Refresh
// ---------------------------------------------------------------------------

$('#refresh-btn').addEventListener('click', async () => {
  const btn = $('#refresh-btn');
  btn.disabled = true;
  btn.querySelector('svg').style.animation = 'spin 0.6s linear infinite';

  try {
    await chrome.runtime.sendMessage({ type: 'REFRESH_EVENTS' });
    const response = await chrome.runtime.sendMessage({ type: 'GET_AUTH_STATUS' });
    if (response?.authenticated) {
      await showSignedIn(response.user);
    }
  } catch (err) {
    console.error('[ScholarCal Popup] Refresh error:', err);
  } finally {
    btn.disabled = false;
    btn.querySelector('svg').style.animation = '';
  }
});

// ---------------------------------------------------------------------------
// Sign out
// ---------------------------------------------------------------------------

$('#signout-btn').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'SIGN_OUT' });
  showState(signedoutState);
});

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

init();
