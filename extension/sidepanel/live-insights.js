/**
 * Live transcript and insights for an extension recording (MTG-026).
 *
 * The side panel recorded and uploaded audio but never showed anything back:
 * no transcript, no topics, no questions, and no way to pick the insight mode
 * the web companion already offers. This polls the same durable endpoints the
 * web and iPhone use — the transcript by segment index, then insights for the
 * text that changed — and renders them under the recorder.
 *
 * One object per panel. It knows nothing about capture: the recorder tells it
 * when a session starts and stops, which keeps it testable with a fake API.
 */
(() => {
  'use strict';

  const MODES = [
    { id: 'lecture', label: 'Lecture' },
    { id: 'meeting', label: 'Meeting' },
    { id: 'business', label: 'Business' },
    { id: 'event', label: 'Event' },
  ];
  const MODE_STORAGE_KEY = 'scholarcal_insight_mode';
  const TRANSCRIPT_POLL_MS = 15_000;
  const INSIGHTS_EVERY_MS = 35_000;
  const MAX_SEGMENTS_FOR_INSIGHTS = 24;
  const MAX_INSIGHT_CHARS = 6_000;

  function isMode(value) {
    return MODES.some((mode) => mode.id === value);
  }

  /** Merge segments by index; a later read of the same index replaces it. */
  function mergeSegments(existing, incoming) {
    const byIndex = new Map(existing.map((segment) => [segment.segment_index, segment]));
    let changed = false;
    for (const segment of incoming) {
      if (!Number.isInteger(segment?.segment_index) || typeof segment.text !== 'string') continue;
      const previous = byIndex.get(segment.segment_index);
      if (previous && previous.text === segment.text) continue;
      byIndex.set(segment.segment_index, { segment_index: segment.segment_index, text: segment.text });
      changed = true;
    }
    if (!changed) return existing;
    return [...byIndex.values()].sort((a, b) => a.segment_index - b.segment_index);
  }

  class LiveInsights {
    constructor({ api, root, storage, timers = globalThis }) {
      this.api = api;
      this.root = root;
      this.storage = storage;
      this.timers = timers;
      this.mode = 'lecture';
      this.meetingId = null;
      this.segments = [];
      this.pendingInsightText = false;
      this.lastInsightsAt = 0;
      this.timer = null;
      this.polling = null;
      this.generation = 0;
    }

    async init() {
      try {
        const stored = await this.storage?.get?.(MODE_STORAGE_KEY);
        if (isMode(stored?.[MODE_STORAGE_KEY])) this.mode = stored[MODE_STORAGE_KEY];
      } catch {
        // A remembered mode is a convenience.
      }
      const select = this.root.modeSelect;
      if (select) {
        select.replaceChildren?.(...MODES.map((mode) => {
          const option = document.createElement('option');
          option.value = mode.id;
          option.textContent = mode.label;
          return option;
        }));
        select.value = this.mode;
        select.addEventListener?.('change', () => { void this.setMode(select.value); });
      }
      this.render();
    }

    async setMode(mode) {
      if (!isMode(mode) || mode === this.mode) return;
      this.mode = mode;
      try { await this.storage?.set?.({ [MODE_STORAGE_KEY]: mode }); } catch { /* not load-bearing */ }
      // Re-read insights for everything heard so far in the new mode.
      if (this.segments.length) {
        this.pendingInsightText = true;
        this.lastInsightsAt = 0;
        if (this.meetingId) void this.poll();
      }
    }

    start(meetingId) {
      this.stopTimer();
      this.generation += 1;
      this.meetingId = meetingId;
      this.segments = [];
      this.insights = null;
      this.pendingInsightText = false;
      this.lastInsightsAt = 0;
      this.notice = 'Waiting for the first minute of audio…';
      this.render();
      this.schedule(0);
    }

    /**
     * One last read after Stop, so the final segment and insights land.
     *
     * It reads the whole transcript, not just past the last index shown: Stop
     * retries uploads that failed earlier, so a lower segment can arrive after
     * a higher one was already displayed.
     */
    async finish() {
      this.stopTimer();
      if (!this.meetingId) return;
      if (this.polling) await this.polling;
      this.lastInsightsAt = 0;
      await this.poll({ final: true, full: true });
      this.meetingId = null;
    }

    /** The recording never started: stop polling a meeting that was cancelled. */
    cancel() {
      this.stopTimer();
      this.generation += 1;
      this.meetingId = null;
      this.segments = [];
      this.insights = null;
      this.notice = '';
      this.render();
    }

    stopTimer() {
      if (this.timer !== null) this.timers.clearTimeout(this.timer);
      this.timer = null;
    }

    schedule(delay) {
      this.stopTimer();
      this.timer = this.timers.setTimeout(() => {
        this.timer = null;
        void this.poll().finally(() => {
          if (this.meetingId) this.schedule(TRANSCRIPT_POLL_MS);
        });
      }, delay);
    }

    async poll({ final = false, full = false } = {}) {
      if (this.polling) return this.polling;
      const generation = this.generation;
      const meetingId = this.meetingId;
      if (!meetingId) return undefined;
      this.polling = (async () => {
        try {
          const after = !full && this.segments.length ? this.segments[this.segments.length - 1].segment_index : -1;
          const response = await this.api(`/api/meetings/${encodeURIComponent(meetingId)}/transcript?after_index=${after}`);
          if (generation !== this.generation) return;
          const incoming = Array.isArray(response?.data) ? response.data : [];
          const merged = mergeSegments(this.segments, incoming);
          if (merged !== this.segments) {
            this.segments = merged;
            this.pendingInsightText = true;
            this.notice = '';
          }
          const due = final || Date.now() - this.lastInsightsAt >= INSIGHTS_EVERY_MS;
          if (this.pendingInsightText && due) {
            const text = this.segments.slice(-MAX_SEGMENTS_FOR_INSIGHTS)
              .map((segment) => segment.text).join(' ').slice(-MAX_INSIGHT_CHARS);
            const result = await this.api(`/api/meetings/${encodeURIComponent(meetingId)}/insights`, 'POST', {
              mode: this.mode,
              transcript_text: text,
            });
            if (generation !== this.generation) return;
            if (result?.insights) this.insights = result.insights;
            this.pendingInsightText = false;
            this.lastInsightsAt = Date.now();
          }
        } catch (error) {
          // The next poll retries; the recording itself is unaffected.
          this.notice = this.segments.length ? '' : 'Live transcript is not available right now. The recording is still being saved.';
          console.warn('[ScholarCal] Live transcript poll failed:', error);
        } finally {
          this.polling = null;
          this.render();
        }
      })();
      return this.polling;
    }

    render() {
      const { transcript, notice, topics, questions, actions, section } = this.root;
      const visible = Boolean(this.meetingId) || this.segments.length > 0;
      section?.classList?.toggle('hidden', !visible);
      if (notice) {
        notice.textContent = this.notice || '';
        notice.classList?.toggle('hidden', !this.notice);
      }
      if (transcript) {
        const follow = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 24;
        transcript.replaceChildren(...this.segments.map((segment) => {
          const line = document.createElement('p');
          line.textContent = segment.text;
          return line;
        }));
        if (follow) transcript.scrollTop = transcript.scrollHeight;
      }
      const fill = (list, items) => {
        if (!list) return;
        const values = Array.isArray(items) ? items.filter((item) => typeof item === 'string') : [];
        list.replaceChildren(...values.map((item) => {
          const entry = document.createElement('li');
          entry.textContent = item;
          return entry;
        }));
        list.parentElement?.classList?.toggle('hidden', values.length === 0);
      };
      fill(topics, this.insights?.topics);
      fill(questions, this.insights?.questions);
      fill(actions, this.insights?.action_items);
    }
  }

  globalThis.ScholarCalLiveInsights = { LiveInsights, mergeSegments, MODES };
})();
