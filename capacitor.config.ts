import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.scholarcal.app',
  appName: 'ScholarCal',
  webDir: 'mobile/dist',
  ios: {
    contentInset: 'never',
    allowsLinkPreview: false,
    scrollEnabled: true,
    // Without this the web view falls back to UIColor.systemBackground, which
    // is pure black in dark mode — and that is what shows through anywhere the
    // page has not painted, most visibly behind the status bar.
    backgroundColor: '#070b14',
  },
  android: {
    backgroundColor: '#070b14',
  },
  plugins: {
    PushNotifications: { presentationOptions: ['badge', 'sound', 'banner', 'list'] },
    SplashScreen: {
      launchAutoHide: false,
      launchShowDuration: 3000,
      backgroundColor: '#070b14',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true,
    },
    StatusBar: {
      // Capacitor DARK means light icons on our dark surface (UIKit lightContent).
      style: 'DARK',
      // The web view runs under the status bar, so the app reaches the top of
      // the screen instead of starting below a painted strip of #070b14.
      //
      // This also switches on layout that was already written: iOS reports
      // safe-area-inset-top as 0 while the web view starts below the status
      // bar, so every `env(safe-area-inset-top)` in styles.css — the calendar
      // header, screen content, the note editor, sheets — was computing to
      // nothing. They start doing their job the moment the web view owns those
      // pixels.
      overlaysWebView: true,
    },
    Keyboard: {
      resize: 'native',
      style: 'dark',
      resizeOnFullScreen: true,
    },
  },
}

export default config
