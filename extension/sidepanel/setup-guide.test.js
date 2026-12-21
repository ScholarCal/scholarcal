import { describe, expect, it } from 'vitest';
import './setup-guide.js';

describe('extension setup guide', () => {
  it('shows each guide version once', () => {
    const guide = globalThis.ScholarCalSetupGuide;
    expect(guide.isComplete(null)).toBe(false);
    expect(guide.isComplete({ version: guide.VERSION - 1 })).toBe(false);
    expect(guide.isComplete({ version: guide.VERSION })).toBe(true);
  });
});
