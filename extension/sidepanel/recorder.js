/**
 * ScholarCal extension meeting recorder.
 *
 * Runs inside the extension side panel, records only after an explicit user
 * gesture and browser audio permission, then sends
 * complete one-minute WebM chunks to the service worker. The worker owns
 * authenticated network access.
 *
 */
(() => {
  'use strict';

  const CHUNK_MS = 60_000;
  // An MV3 service worker is terminated after ~30 s without events, and an
  // open port alone does not count. A message on the port does (Chrome 114+),
  // so the recorder pings well inside that window while it owns a session.
  const HEARTBEAT_MS = 20_000;
  // AudioContext.resume() can stay pending forever once the permission prompts
  // have consumed the click's user activation. Bound the wait.
  const AUDIO_RESUME_TIMEOUT_MS = 1_500;
  const state = {
    active: false,
    paused: false,
    finalizing: false,
    meetingId: null,
    recorder: null,
    captureStream: null,
    sourceStreams: [],
    audioContext: null,
    cycleTimer: null,
    elapsedTimer: null,
    elapsedSeconds: 0,
    rotationChain: Promise.resolve(),
    uploadChain: Promise.resolve(),
    uploadError: null,
    pendingUploads: new Map(),
    captureError: null,
    lifecyclePort: null,
    live: null,
    lifecycleMeetingId: null,
    heartbeatTimer: null,
    captureNotice: '',
  };

  const byId = (id) => document.getElementById(id);

  function setStatus(message, tone = 'neutral') {
    const element = byId('record-status');
    if (!element) return;
    element.textContent = message;
    element.dataset.tone = tone;
  }

  function setError(message = '') {
    const element = byId('record-error');
    if (!element) return;
    element.textContent = message;
    element.classList.toggle('hidden', !message);
  }

  function requestError(response, fallback) {
    const message = typeof response?.data?.error === 'string' && response.data.error.trim()
      ? response.data.error.trim()
      : fallback;
    const error = new Error(message);
    error.scholarCalResponse = response;
    return error;
  }

  function clearUsageLimit() {
    globalThis.ScholarCalUpgrade?.clear?.(byId('record-upgrade'));
  }

  function showUsageLimit(value, fallbackFeature) {
    const response = value?.scholarCalResponse || value;
    const rendered = Boolean(globalThis.ScholarCalUpgrade?.render?.(
      byId('record-upgrade'),
      response,
      fallbackFeature,
    ));
    if (rendered) setError('');
    return rendered;
  }

  function isUsageLimit(value, fallbackFeature) {
    const response = value?.scholarCalResponse || value;
    return Boolean(globalThis.ScholarCalUpgrade?.normalize?.(response, fallbackFeature));
  }

  function formatElapsed(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainder = seconds % 60;
    return [hours, minutes, remainder]
      .map((value) => String(value).padStart(2, '0'))
      .join(':');
  }

  function renderState() {
    const start = byId('record-start');
    const pause = byId('record-pause');
    const stop = byId('record-stop');
    const timer = byId('record-timer');
    const title = byId('record-title');
    const consent = byId('record-consent');
    const systemAudio = byId('record-system-audio');

    if (start) start.disabled = state.active || state.finalizing || Boolean(state.meetingId);
    if (pause) {
      pause.disabled = !state.active || state.finalizing;
      pause.textContent = state.paused ? 'Resume' : 'Pause';
    }
    if (stop) {
      stop.disabled = !state.meetingId || state.finalizing;
      stop.textContent = !state.active && state.meetingId ? 'Retry stop' : 'Stop';
    }
    if (title) title.disabled = state.active || state.finalizing;
    if (consent) consent.disabled = state.active || state.finalizing;
    if (systemAudio) systemAudio.disabled = state.active || state.finalizing;
    if (timer) timer.textContent = formatElapsed(state.elapsedSeconds);
  }

  function preferredMimeType() {
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/ogg;codecs=opus',
      'audio/webm',
    ];
    return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
  }

  async function resumeWithin(context, timeoutMs) {
    if (context.state === 'running') return true;
    let timer = null;
    try {
      await Promise.race([
        Promise.resolve(context.resume()).catch(() => {}),
        new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    return context.state === 'running';
  }

  /**
   * Mix microphone and shared-tab audio, or return null when the mix cannot
   * run. A MediaStreamDestination on a context that is not running emits
   * digital silence, so a suspended context would record a whole lecture of
   * nothing (MTG-024). The caller falls back to the raw microphone instead.
   */
  async function mixAudioStreams(streams) {
    const context = new AudioContext();
    if (!(await resumeWithin(context, AUDIO_RESUME_TIMEOUT_MS))) {
      void Promise.resolve(context.close()).catch(() => {});
      return null;
    }
    const destination = context.createMediaStreamDestination();
    for (const stream of streams) {
      if (stream.getAudioTracks().length === 0) continue;
      context.createMediaStreamSource(stream).connect(destination);
    }
    if (destination.stream.getAudioTracks().length === 0) {
      await context.close();
      throw new Error('The selected source did not provide audio.');
    }
    state.audioContext = context;
    return destination.stream;
  }

  async function acquireCapture(includeSystemAudio) {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('This browser does not support extension audio recording.');
    }

    // getDisplayMedia requires transient user activation, so invoke it before
    // any awaited microphone prompt when shared audio was requested.
    const display = includeSystemAudio
      ? await (() => {
          if (!navigator.mediaDevices.getDisplayMedia) {
            throw new Error('Shared-tab audio is not supported in this browser.');
          }
          return navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        })()
      : null;
    if (display) state.sourceStreams.push(display);

    const microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.sourceStreams.push(microphone);
    if (!display) return microphone;

    display.getVideoTracks().forEach((track) => track.stop());

    if (display.getAudioTracks().length === 0) {
      throw new Error('Share a browser tab and enable “Share tab audio” to record lecture audio.');
    }
    const mixed = await mixAudioStreams([microphone, display]);
    if (mixed) return mixed;
    display.getTracks().forEach((track) => track.stop());
    state.captureNotice = 'Could not mix the shared tab audio, so only the microphone is being recorded.';
    return microphone;
  }

  async function api(path, method = 'GET', body) {
    const response = await chrome.runtime.sendMessage({
      type: 'API_FETCH',
      path,
      method,
      ...(body === undefined ? {} : { body }),
    });
    if (!response || response.status < 200 || response.status >= 300) {
      throw requestError(
        response,
        `ScholarCal request failed (${response?.status || 'offline'})`,
      );
    }
    return response.data;
  }

  function bytesToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  }

  async function uploadBlob(blob, metadata) {
    const audioBase64 = bytesToBase64(await blob.arrayBuffer());
    let lastError = null;

    // Keep the Blob in this closure until the service worker confirms that the
    // server transcribed it. Transient failures therefore do not discard the
    // only copy of a lecture segment.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await chrome.runtime.sendMessage({
        type: 'UPLOAD_MEETING_AUDIO',
        meetingId: metadata.meetingId,
        audioBase64,
        mimeType: blob.type || 'audio/webm',
        segmentIndex: metadata.segmentIndex,
        completed: metadata.completed,
        startedAtMs: metadata.startedAtMs,
        endedAtMs: metadata.endedAtMs,
      });
      if (response && response.status >= 200 && response.status < 300) {
        return;
      }
      lastError = requestError(response, 'Could not upload a recording segment.');
      if (isUsageLimit(response, 'meetings_transcription')) throw lastError;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** attempt)));
    }
    throw lastError || new Error('Could not upload a recording segment.');
  }

  function queueUpload(blob, completed) {
    if (!state.meetingId) {
      state.uploadError = new Error('Recording session is missing.');
      return state.uploadChain;
    }
    const endedAtMs = state.elapsedSeconds * 1000;
    const metadata = {
      meetingId: state.meetingId,
      segmentIndex: Number(state.segmentIndex || 0),
      completed,
      startedAtMs: Number(state.chunkStartedAtMs || 0),
      endedAtMs,
    };
    state.segmentIndex = metadata.segmentIndex + 1;
    state.chunkStartedAtMs = endedAtMs;
    state.pendingUploads.set(metadata.segmentIndex, { blob, metadata });
    state.uploadChain = state.uploadChain
      .catch(() => {})
      .then(async () => {
        await uploadBlob(blob, metadata);
        state.pendingUploads.delete(metadata.segmentIndex);
      })
      .catch((error) => {
        state.uploadError ||= error;
        if (showUsageLimit(error, 'meetings_transcription')) {
          setStatus('Weekly transcription limit reached', 'error');
        } else {
          setError(error instanceof Error ? error.message : String(error));
          setStatus('A recording segment is waiting to upload', 'error');
        }
      });
    return state.uploadChain;
  }

  function beginCycle() {
    if (!state.active || state.paused || !state.captureStream) return;
    const mimeType = preferredMimeType();
    const recorder = new MediaRecorder(
      state.captureStream,
      mimeType ? { mimeType, audioBitsPerSecond: 64_000 } : undefined,
    );
    const chunks = [];
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data?.size) chunks.push(event.data);
    });
    recorder.__scholarcalChunks = chunks;
    state.recorder = recorder;
    recorder.start();
    state.cycleTimer = setTimeout(() => queueRotation(false), CHUNK_MS);
  }

  function stopRecorder(recorder) {
    return new Promise((resolve, reject) => {
      if (!recorder || recorder.state === 'inactive') {
        resolve(new Blob(recorder?.__scholarcalChunks || [], {
          type: recorder?.mimeType || preferredMimeType() || 'audio/webm',
        }));
        return;
      }
      recorder.addEventListener('error', () => reject(new Error('The browser recorder stopped unexpectedly.')), { once: true });
      recorder.addEventListener('stop', () => {
        resolve(new Blob(recorder.__scholarcalChunks || [], {
          type: recorder.mimeType || preferredMimeType() || 'audio/webm',
        }));
      }, { once: true });
      recorder.stop();
    });
  }

  function queueRotation(completed) {
    clearTimeout(state.cycleTimer);
    state.cycleTimer = null;
    state.rotationChain = state.rotationChain.catch(() => {}).then(async () => {
      const recorder = state.recorder;
      if (!recorder) return;
      state.recorder = null;
      const blob = await stopRecorder(recorder);
      // Resume capture before any network work so a slow transcription request
      // never creates an audio gap between chunks.
      if (!completed && state.active && !state.paused) beginCycle();
      if (blob.size > 0) queueUpload(blob, completed);
    });
    state.rotationChain = state.rotationChain.catch((error) => {
      state.captureError = error;
      setError(error instanceof Error ? error.message : String(error));
      setStatus('Recorder interrupted', 'error');
    });
    return state.rotationChain;
  }

  function startElapsedTimer() {
    clearInterval(state.elapsedTimer);
    state.elapsedTimer = setInterval(() => {
      if (!state.active || state.paused) return;
      state.elapsedSeconds += 1;
      renderState();
    }, 1000);
  }

  function stopCaptureTracks() {
    const tracks = new Set([
      ...(state.captureStream?.getTracks() || []),
      ...state.sourceStreams.flatMap((stream) => stream.getTracks()),
    ]);
    tracks.forEach((track) => track.stop());
    state.captureStream = null;
    state.sourceStreams = [];
    if (state.audioContext) void state.audioContext.close().catch(() => {});
    state.audioContext = null;
  }

  function stopHeartbeat() {
    clearInterval(state.heartbeatTimer);
    state.heartbeatTimer = null;
  }

  function startHeartbeat() {
    stopHeartbeat();
    state.heartbeatTimer = setInterval(() => {
      try {
        state.lifecyclePort?.postMessage({ type: 'HEARTBEAT', meetingId: state.lifecycleMeetingId });
      } catch {
        // A dead port reports through onDisconnect, which reconnects.
      }
    }, HEARTBEAT_MS);
  }

  function abandonCapture() {
    state.active = false;
    state.paused = false;
    clearTimeout(state.cycleTimer);
    clearInterval(state.elapsedTimer);
    stopHeartbeat();
    stopCaptureTracks();
    setStatus('Recording stopped because the extension was reloaded', 'error');
    setError('Reopen the extension to verify that the partial recording was finalized.');
    renderState();
  }

  /**
   * The service worker is a network proxy, not the owner of capture. Chrome
   * restarts it on its own schedule, which drops this port. Recording must
   * outlive that (MTG-023): reconnect and re-register the session. Only when
   * the extension itself is gone (reload/update) does reconnecting throw, and
   * then no upload can succeed either, so capture is released.
   */
  function openLifecyclePort() {
    const port = chrome.runtime.connect({ name: 'scholarcal-recorder' });
    port.onDisconnect.addListener(() => {
      if (state.lifecyclePort !== port) return;
      state.lifecyclePort = null;
      const meetingId = state.lifecycleMeetingId;
      if (!meetingId) {
        stopHeartbeat();
        return;
      }
      try {
        openLifecyclePort().postMessage({ type: 'SESSION_STARTED', meetingId });
      } catch (error) {
        console.warn('[ScholarCal] Recorder lost the extension background:', error);
        state.lifecycleMeetingId = null;
        if (state.active) abandonCapture();
      }
    });
    state.lifecyclePort = port;
    return port;
  }

  function connectLifecycle(meetingId) {
    const port = state.lifecyclePort || openLifecyclePort();
    state.lifecycleMeetingId = meetingId;
    port.postMessage({ type: 'SESSION_STARTED', meetingId });
    startHeartbeat();
  }

  function notifyLifecycle(type, meetingId) {
    if (type === 'SESSION_STOPPED' || type === 'SESSION_FINISHED') {
      state.lifecycleMeetingId = null;
      stopHeartbeat();
    }
    try {
      state.lifecyclePort?.postMessage({ type, meetingId });
    } catch (error) {
      // The server request is authoritative. A disconnected lifecycle port will
      // independently run its best-effort orphan cleanup in the service worker.
      console.warn('[ScholarCal] Could not update recorder lifecycle:', error);
    }
  }

  async function startRecording() {
    if (state.active || state.finalizing || state.meetingId) return;
    setError('');
    byId('record-microphone-setup')?.classList.add('hidden');
    clearUsageLimit();

    const title = byId('record-title')?.value.trim() || `Lecture ${new Date().toLocaleString()}`;
    const includeSystemAudio = Boolean(byId('record-system-audio')?.checked);
    setStatus('Waiting for audio permission…');
    state.finalizing = true;
    renderState();

    let createdMeetingId = null;
    state.captureNotice = '';
    try {
      state.captureStream = await acquireCapture(includeSystemAudio);
      const response = await api('/api/meetings/start', 'POST', {
        title,
        participants: [],
        source: 'manual',
        capture: { audio: true, screen: false, system_audio: includeSystemAudio },
        context: { workspace: 'personal', tags: ['extension', 'lecture'] },
        consent: { user_confirmed_recording: true, disclaimer_version: 'extension-consent-v2' },
      });
      const meetingId = response?.data?.meeting_id;
      if (!meetingId) throw new Error('ScholarCal did not return a recording session.');
      createdMeetingId = meetingId;

      state.meetingId = meetingId;
      state.segmentIndex = 0;
      state.chunkStartedAtMs = 0;
      state.elapsedSeconds = 0;
      state.uploadError = null;
      state.pendingUploads.clear();
      state.captureError = null;
      state.rotationChain = Promise.resolve();
      state.uploadChain = Promise.resolve();
      state.active = true;
      state.paused = false;
      state.finalizing = false;
      connectLifecycle(meetingId);
      beginCycle();
      // Only once capture is really running, so a failed start leaves nothing polling.
      state.live?.start(meetingId);
      startElapsedTimer();
      const mixed = includeSystemAudio && !state.captureNotice;
      setStatus(mixed ? 'Recording microphone + shared audio' : 'Recording microphone', 'recording');
      if (state.captureNotice) setError(state.captureNotice);
    } catch (error) {
      state.live?.cancel();
      clearTimeout(state.cycleTimer);
      clearInterval(state.elapsedTimer);
      stopCaptureTracks();
      state.active = false;
      state.paused = false;
      state.recorder = null;

      const meetingId = state.meetingId || createdMeetingId;
      let cleanupError = null;
      if (meetingId) {
        setStatus('Cleaning up the recording session…');
        try {
          await api(`/api/meetings/${meetingId}/stop`, 'POST', {
            finalize: false,
            generate_summary: false,
            generate_recommendations: false,
            client_will_process: true,
          });
          notifyLifecycle('SESSION_FINISHED', meetingId);
          state.meetingId = null;
        } catch (stopError) {
          // Keep the id so the Stop button becomes a retry instead of silently
          // abandoning a server-side session in the recording state.
          state.meetingId = meetingId;
          cleanupError = stopError;
        }
      }

      state.finalizing = false;
      if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDismissedError') {
        byId('record-microphone-setup')?.classList.remove('hidden');
      }
      const originalMessage = error instanceof Error ? error.message : String(error);
      const cleanupMessage = cleanupError instanceof Error ? cleanupError.message : String(cleanupError || '');
      if (!cleanupError && showUsageLimit(error, 'meetings_recorded')) {
        setStatus('Weekly recording limit reached', 'error');
      } else {
        setStatus(cleanupError ? 'Recording session needs cleanup' : 'Ready', cleanupError ? 'error' : 'neutral');
        setError(cleanupError ? `${originalMessage} Cleanup also failed: ${cleanupMessage}` : originalMessage);
      }
    }
    renderState();
  }

  function togglePause() {
    if (!state.active || state.finalizing) return;
    const recorder = state.recorder;
    if (state.paused) {
      state.paused = false;
      if (recorder?.state === 'paused') {
        recorder.resume();
        state.cycleTimer = setTimeout(() => queueRotation(false), CHUNK_MS);
      } else if (!recorder) {
        // A minute rotation temporarily clears state.recorder while awaiting
        // the old recorder's stop event. Queue the restart behind that work so
        // Resume cannot get stuck when Pause landed immediately before the
        // rotation detached the recorder.
        state.rotationChain = state.rotationChain.catch(() => {}).then(() => {
          if (state.active && !state.paused && !state.recorder) beginCycle();
        });
      }
      setStatus('Recording resumed', 'recording');
    } else {
      state.paused = true;
      if (recorder?.state === 'recording') recorder.pause();
      clearTimeout(state.cycleTimer);
      state.cycleTimer = null;
      setStatus('Recording paused', 'paused');
    }
    renderState();
  }

  async function stopRecording() {
    if (state.finalizing || !state.meetingId) return;
    setError('');
    state.finalizing = true;
    state.active = false;
    state.paused = false;
    clearTimeout(state.cycleTimer);
    clearInterval(state.elapsedTimer);
    setStatus('Uploading final audio…');
    renderState();

    let serverStopped = false;
    let artifactsProcessed = false;
    try {
      await queueRotation(true);
      // MediaRecorder has emitted its final dataavailable/stop events at this
      // point. Release the microphone/shared-tab tracks before any upload or
      // transcription wait so Stop has immediate privacy semantics.
      stopCaptureTracks();
      await state.uploadChain;
      for (const [index, pending] of state.pendingUploads) {
        await uploadBlob(pending.blob, pending.metadata);
        state.pendingUploads.delete(index);
      }
      state.uploadError = null;
      // /stop finalizes transcript state from the durable segments already
      // uploaded. Never send fake or empty media merely to mark completion.
      await api(`/api/meetings/${state.meetingId}/stop`, 'POST', {
        finalize: true,
        generate_summary: true,
        generate_recommendations: true,
        client_will_process: true,
      });
      serverStopped = true;
      // The service worker should no longer issue an orphan-stop if the side
      // panel closes while the explicit artifact request below is in flight.
      notifyLifecycle('SESSION_STOPPED', state.meetingId);
      setStatus('Generating transcript and summary…', 'processing');
      await api(`/api/meetings/${state.meetingId}/process`, 'POST', {
        generate_summary: true,
        generate_recommendations: true,
        extract_action_items: true,
      });
      artifactsProcessed = true;
      // Final transcript read so the last minute and its questions show up.
      await state.live?.finish();
      const notesRoot = document.querySelector?.('.sc-notes-workspace');
      if (notesRoot) void globalThis.ScholarCalNotesWorkspace?.reload(notesRoot);
      notifyLifecycle('SESSION_FINISHED', state.meetingId);
      if (state.uploadError || state.captureError) {
        setStatus('Saved with a partial transcript', 'error');
        const partialError = state.uploadError || state.captureError;
        if (!showUsageLimit(partialError, 'meetings_transcription')) {
          setError(partialError?.message || 'Some audio could not be captured.');
        }
      } else {
        setStatus('Saved to ScholarCal meetings', 'success');
      }
    } catch (error) {
      stopCaptureTracks();
      if (showUsageLimit(error, 'meetings_transcription')) {
        setStatus('Weekly meeting limit reached', 'error');
      } else {
        setStatus('Recording stopped with an error', 'error');
        setError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      state.finalizing = false;
      if (serverStopped && artifactsProcessed) state.meetingId = null;
      state.recorder = null;
      renderState();
    }
  }

  function init() {
    byId('record-microphone-setup')?.addEventListener('click', () => {
      void chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel/microphone.html') });
    });
    const LiveInsights = globalThis.ScholarCalLiveInsights?.LiveInsights;
    if (LiveInsights && byId('record-live')) {
      state.live = new LiveInsights({
        api,
        storage: chrome.storage?.local,
        root: {
          section: byId('record-live'),
          modeSelect: byId('record-insight-mode'),
          notice: byId('record-live-notice'),
          transcript: byId('record-transcript'),
          topics: byId('record-topics'),
          questions: byId('record-questions'),
          actions: byId('record-actions'),
        },
      });
      void state.live.init();
    }
    byId('record-start')?.addEventListener('click', startRecording);
    byId('record-pause')?.addEventListener('click', togglePause);
    byId('record-stop')?.addEventListener('click', stopRecording);
    window.addEventListener('beforeunload', () => {
      if (!state.active) return;
      stopCaptureTracks();
    });
    renderState();
  }

  window.ScholarCalRecorder = { init, startRecording, stopRecording };
})();
