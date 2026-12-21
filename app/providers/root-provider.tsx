'use client';

import { ThemeProvider } from 'next-themes';
import { AuthProvider } from '@/providers/AuthProvider';
import { Toaster } from '@/components/ui/toaster';
import { NotificationAlertsProvider } from '@/components/notifications/NotificationAlertsProvider';

export function RootProvider({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <ThemeProvider
        attribute="class"
        defaultTheme="dark"
        enableSystem
        disableTransitionOnChange
      >
        {children}
        <NotificationAlertsProvider />
        <Toaster />
      </ThemeProvider>
    </AuthProvider>
  );
} 
