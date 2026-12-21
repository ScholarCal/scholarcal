/**
 * Shared weekly-usage limit UI for the ScholarCal extension.
 *
 * The service owns entitlement decisions. This module only recognizes the
 * typed limit response and asks the service worker to open one narrowly
 * allowlisted first-party pricing route. It never builds a checkout URL or
 * handles payment details inside the extension.
 */
(function initUsageLimitUpgrade(globalScope) {
  'use strict';

  const USAGE_LIMIT_CODE = 'USAGE_LIMIT_REACHED';
  const FEATURES = Object.freeze({
    ai_scheduling: Object.freeze({
      key: 'ai_scheduling',
      label: 'AI scheduling',
      singular: 'AI scheduling request',
      plural: 'AI scheduling requests',
    }),
    notes_created: Object.freeze({
      key: 'notes_created',
      label: 'Notes',
      singular: 'note',
      plural: 'notes',
    }),
    meetings_recorded: Object.freeze({
      key: 'meetings_recorded',
      label: 'Meeting recording',
      singular: 'meeting',
      plural: 'meetings',
    }),
    meetings_transcription: Object.freeze({
      key: 'meetings_transcription',
      label: 'Meeting transcription',
      singular: 'transcription minute',
      plural: 'transcription minutes',
    }),
  });
  const FEATURE_ALIASES = Object.freeze({
    recorded_meetings: 'meetings_recorded',
    meeting_transcription_minutes: 'meetings_transcription',
  });

  function record(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  }

  function typedPayload(value) {
    const outer = record(value);
    if (!outer) return null;
    const data = record(outer.data);
    const candidates = [
      data && record(data.error),
      data,
      record(outer.error),
      outer,
    ];
    return candidates.find((candidate) => candidate?.code === USAGE_LIMIT_CODE) || null;
  }

  function allowedFeature(value) {
    if (typeof value !== 'string') return null;
    const canonical = FEATURE_ALIASES[value] || value;
    return FEATURES[canonical] ? canonical : null;
  }

  function finiteQuota(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  }

  function normalize(value, fallbackFeature) {
    const payload = typedPayload(value);
    if (!payload) return null;
    const feature = allowedFeature(payload.feature) || allowedFeature(fallbackFeature);
    if (!feature) return null;
    return Object.freeze({
      code: USAGE_LIMIT_CODE,
      feature,
      tier: typeof payload.tier === 'string' && payload.tier.trim()
        ? payload.tier.trim().toLowerCase()
        : 'free',
      limit: finiteQuota(payload.limit),
      used: finiteQuota(payload.used),
      requested: finiteQuota(payload.requested),
      remaining: finiteQuota(payload.remaining),
      resetAt: typeof payload.reset_at === 'string'
        ? payload.reset_at
        : typeof payload.resetAt === 'string'
          ? payload.resetAt
          : null,
    });
  }

  // Internal tier keys stay pro/max; users see Plus (pro) and Pro (max).
  function planLabel(tier) {
    if (tier === 'pro' || tier === 'team_pro') return 'Plus';
    if (tier === 'max' || tier === 'team_max') return 'Pro';
    return 'Free';
  }

  function quotaLabel(feature, value) {
    const definition = FEATURES[feature];
    return `${value} ${value === 1 ? definition.singular : definition.plural}`;
  }

  function resetLabel(resetAt) {
    if (!resetAt) return '';
    const date = new Date(resetAt);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }

  function copyFor(limit) {
    const definition = FEATURES[limit.feature];
    const currentPlan = planLabel(limit.tier);
    let usage = `You reached your ${definition.label.toLowerCase()} allowance for this week.`;
    if (limit.used !== null && limit.limit !== null) {
      usage = `You’ve used ${quotaLabel(limit.feature, limit.used)} of the ${quotaLabel(limit.feature, limit.limit)} included with ${currentPlan} this week.`;
    } else if (limit.limit !== null) {
      usage = `${currentPlan} includes ${quotaLabel(limit.feature, limit.limit)} each week.`;
    }
    const reset = resetLabel(limit.resetAt);
    const isTop = currentPlan === 'Pro';
    const isPlus = currentPlan === 'Plus';
    return Object.freeze({
      title: `${definition.label} weekly limit reached`,
      usage,
      reset: reset ? `Your allowance resets ${reset}.` : 'Your allowance resets automatically each week.',
      sharedPlan: isTop
        ? 'Your Pro plan is shared across the ScholarCal web, desktop, and browser apps. You can wait for the reset or review your plan.'
        : isPlus
          ? 'Upgrade to Pro once for higher allowances across the ScholarCal web, desktop, and browser apps.'
          : 'Upgrade once to use the same Plus or Pro plan on the ScholarCal web, desktop, and browser apps.',
      button: isTop ? 'Review plan' : isPlus ? 'View Pro' : 'Compare Plus & Pro',
    });
  }

  function clear(container) {
    if (container?.replaceChildren) container.replaceChildren();
  }

  function textElement(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  }

  function render(container, value, fallbackFeature) {
    if (!container?.replaceChildren) return false;
    const limit = normalize(value, fallbackFeature);
    if (!limit) return false;

    const copy = copyFor(limit);
    const card = document.createElement('section');
    card.className = 'sp-upgrade-card';
    card.dataset.scUsageUpgrade = limit.feature;
    card.setAttribute('aria-labelledby', `sc-upgrade-title-${limit.feature}`);

    const eyebrow = textElement('p', 'sp-upgrade-eyebrow', 'Weekly plan allowance');
    const title = textElement('h3', 'sp-upgrade-title', copy.title);
    title.id = `sc-upgrade-title-${limit.feature}`;
    const usage = textElement('p', 'sp-upgrade-copy', copy.usage);
    const reset = textElement('p', 'sp-upgrade-reset', copy.reset);
    const sharedPlan = textElement('p', 'sp-upgrade-shared-plan', copy.sharedPlan);
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'sp-upgrade-action';
    action.textContent = copy.button;
    const status = textElement('p', 'sp-upgrade-status', '');
    status.hidden = true;
    status.setAttribute('role', 'status');

    action.addEventListener('click', async () => {
      action.disabled = true;
      status.hidden = true;
      try {
        const response = await chrome.runtime.sendMessage({
          type: 'OPEN_UPGRADE_PAGE',
          feature: limit.feature,
        });
        if (response?.error) throw new Error(response.error);
      } catch {
        status.textContent = 'Could not open ScholarCal pricing. Please try again.';
        status.hidden = false;
      } finally {
        action.disabled = false;
      }
    });

    card.append(eyebrow, title, usage, reset, sharedPlan, action, status);
    container.replaceChildren(card);
    return true;
  }

  globalScope.ScholarCalUpgrade = Object.freeze({
    clear,
    copyFor,
    normalize,
    render,
  });
  globalScope.ScholarCalUpgradeTestUtils = Object.freeze({
    FEATURES,
    FEATURE_ALIASES,
    USAGE_LIMIT_CODE,
    allowedFeature,
    copyFor,
    normalize,
    resetLabel,
    typedPayload,
  });
})(globalThis);
