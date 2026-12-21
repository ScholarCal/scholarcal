import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import './upgrade.js';

const upgrade = globalThis.ScholarCalUpgrade;
const utils = globalThis.ScholarCalUpgradeTestUtils;

class FakeElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.className = '';
    this.dataset = {};
    this.disabled = false;
    this.hidden = false;
    this.listeners = new Map();
    this.textContent = '';
    this.type = '';
  }

  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) {
    this.children = children;
  }

  setAttribute(name, value) {
    this[name] = value;
  }
}

describe('extension weekly-limit upgrade UI', () => {
  let originalChrome;
  let originalDocument;

  beforeEach(() => {
    originalChrome = globalThis.chrome;
    originalDocument = globalThis.document;
    globalThis.document = { createElement: (tagName) => new FakeElement(tagName) };
  });

  afterEach(() => {
    if (originalChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originalChrome;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });

  it('recognizes only the typed weekly-limit contract and allowed features', () => {
    expect(utils.normalize({
      status: 429,
      data: {
        error: 'Weekly usage limit reached',
        code: 'USAGE_LIMIT_REACHED',
        feature: 'notes_created',
        tier: 'free',
        limit: 10,
        used: 10,
        remaining: 0,
        resetAt: '2026-07-20T00:00:00.000Z',
      },
    }, 'ai_scheduling')).toMatchObject({
      code: 'USAGE_LIMIT_REACHED',
      feature: 'notes_created',
      tier: 'free',
      limit: 10,
      used: 10,
      remaining: 0,
    });

    expect(utils.normalize({ code: 'RATE_LIMITED', feature: 'notes_created' }, 'notes_created')).toBeNull();
    expect(utils.normalize({ code: 'USAGE_LIMIT_REACHED', feature: 'checkout' }, 'checkout')).toBeNull();
    expect(utils.normalize({
      code: 'USAGE_LIMIT_REACHED',
      feature: 'notes_created',
      limit: null,
      remaining: null,
    }, 'notes_created')).toMatchObject({ limit: null, remaining: null });
  });

  it('renders contextual quota copy and opens only the typed worker action', async () => {
    const sendMessage = vi.fn(async () => ({ success: true }));
    globalThis.chrome = { runtime: { sendMessage } };
    const container = new FakeElement();
    const response = {
      code: 'USAGE_LIMIT_REACHED',
      feature: 'meetings_transcription',
      tier: 'pro',
      used: 180,
      limit: 180,
      resetAt: '2026-07-20T00:00:00.000Z',
    };

    expect(upgrade.render(container, response, 'meetings_recorded')).toBe(true);
    const card = container.children[0];
    expect(card.dataset.scUsageUpgrade).toBe('meetings_transcription');
    expect(card.children.map((child) => child.textContent).join(' ')).toContain(
      '180 transcription minutes',
    );
    const button = card.children.find((child) => child.tagName === 'BUTTON');
    await button.listeners.get('click')();

    expect(sendMessage).toHaveBeenCalledWith({
      type: 'OPEN_UPGRADE_PAGE',
      feature: 'meetings_transcription',
    });
  });

  it('uses the surface fallback only when a typed response omits its feature', () => {
    expect(utils.normalize({ code: 'USAGE_LIMIT_REACHED', limit: 10 }, 'ai_scheduling')).toMatchObject({
      feature: 'ai_scheduling',
      limit: 10,
    });
  });

  it('normalizes public meeting aliases and snake-case reset timestamps', () => {
    expect(utils.normalize({
      code: 'USAGE_LIMIT_REACHED',
      feature: 'meeting_transcription_minutes',
      tier: 'max',
      limit: 480,
      used: 480,
      remaining: 0,
      reset_at: '2026-07-20T00:00:00.000Z',
    }, 'meetings_recorded')).toMatchObject({
      feature: 'meetings_transcription',
      resetAt: '2026-07-20T00:00:00.000Z',
    });

    expect(utils.normalize({
      code: 'USAGE_LIMIT_REACHED',
      feature: 'recorded_meetings',
      limit: 1,
    }, 'ai_scheduling')).toMatchObject({ feature: 'meetings_recorded' });
  });
});
