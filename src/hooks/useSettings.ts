import { useState, useEffect } from 'react';
import type { Settings } from '@/types/settings';

const defaultSettings: Settings = {
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  startOfWeek: 'sunday',
  timeFormat: '12',
  showWeekNumbers: false,
  enableReminders: true,
  darkMode: false,
  showEventLocation: true,
  showEventDescription: true,
  notifications: {
    enabled: true,
    channels: {
      email: true,
      push: true,
      sms: false
    },
    defaultTiming: [
      { value: 10, enabled: true },
      { value: 30, enabled: true },
      { value: 60, enabled: false }
    ]
  },
  profile: {
    name: 'User',
    email: 'user@example.com',
    language: 'en',
  },
  security: {
    twoFactorEnabled: false,
    lastPasswordChange: new Date().toISOString(),
    sessionTimeout: 30
  },
  showPublicHolidays: false,
  publicHolidayCalendarId: 'en.usa#holiday@group.v.calendar.google.com',
};

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(() => {
    if (typeof window === 'undefined') return defaultSettings;
    const saved = localStorage.getItem('calendarSettings');
    return saved ? JSON.parse(saved) : defaultSettings;
  });

  useEffect(() => {
    localStorage.setItem('calendarSettings', JSON.stringify(settings));
  }, [settings]);

  const updateSettings = (newSettings: Partial<Settings>) => {
    setSettings(prev => ({ ...prev, ...newSettings }));
  };

  return { settings, updateSettings };
}
