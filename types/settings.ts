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
  scheduling: {
    scheduleOverClashes?: boolean;
    bufferMinutes: number;
    dayStartHour: number;
    dayEndHour: number;
    maxDailyScheduledHours: number;
  };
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
  publicHolidayCalendarId: string;
}
