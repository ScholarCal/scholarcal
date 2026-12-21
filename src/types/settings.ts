export interface NotificationChannel {
  email: boolean;
  push: boolean;
  sms: boolean;
}

export interface NotificationTiming {
  value: number; // minutes
  enabled: boolean;
}

export interface UserProfile {
  name: string;
  email: string;
  avatar?: string;
  language: string;
}

export interface SecuritySettings {
  twoFactorEnabled: boolean;
  lastPasswordChange: string;
  sessionTimeout: number; // minutes
}

export interface Settings {
  timeZone: string;
  startOfWeek: 'sunday' | 'monday';
  timeFormat: '12' | '24';
  showWeekNumbers: boolean;
  enableReminders: boolean;
  darkMode: boolean;
  showEventLocation: boolean;
  showEventDescription: boolean;
  notifications: {
    enabled: boolean;
    channels: {
      email: boolean;
      push: boolean;
      sms: boolean;
    };
    defaultTiming: Array<{
      value: number;
      enabled: boolean;
    }>;
    /** Apply the default times to events synced from linked calendars. */
    syncedEventReminders: boolean;
  };
  profile: {
    name: string;
    email: string;
    language: string;
  };
  security: {
    twoFactorEnabled: boolean;
    lastPasswordChange: string;
    sessionTimeout: number;
  };
  showPublicHolidays: boolean;
  /** 'vertical' (continuous month feed) or 'horizontal' (swipe between periods). */
  calendarScrollDirection?: 'vertical' | 'horizontal';
  publicHolidayCalendarId: string;
  /**
   * Scheduling preferences — how the assistant spaces what it books.
   * `bufferMinutes` is the fix for back-to-back proposals: the free-window
   * search pads busy spans by it, so adjacent times are never offered.
   */
  scheduling: {
    scheduleOverClashes?: boolean;
    bufferMinutes: number;
    dayStartHour: number;
    dayEndHour: number;
    maxDailyScheduledHours: number;
  };
}
