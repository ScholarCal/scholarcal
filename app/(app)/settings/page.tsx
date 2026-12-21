"use client";

import { Suspense } from 'react';
import { SettingsPage } from '@/components/settings/SettingsPage';

/**
 * SettingsPage reads `?tab=` via useSearchParams so other surfaces can deep-link
 * to a specific tab. That opts the route into client-side rendering, and without
 * a Suspense boundary Next fails the production build while prerendering this
 * page. It compiles fine in dev either way, so this boundary is load-bearing —
 * removing it breaks the deploy, not the local run.
 */
export default function Settings() {
  return (
    <Suspense fallback={null}>
      <SettingsPage />
    </Suspense>
  );
}
