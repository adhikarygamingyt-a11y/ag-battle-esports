import type { CapacitorConfig } from '@capacitor/cli';

const serverUrl = (process.env.CAPACITOR_SERVER_URL || '').trim();

const config: CapacitorConfig = {
  appId: 'com.agbattle.app',
  appName: 'AG BATTLE',
  webDir: 'dist',
  backgroundColor: '#04060b',
  server: serverUrl
    ? {
        url: serverUrl,
        androidScheme: 'https',
        cleartext: false,
        allowNavigation: [
          '*.run.app',
          '*.firebaseapp.com',
          '*.google.com',
          '*.googleusercontent.com',
        ],
      }
    : {
        androidScheme: 'https',
        allowNavigation: [
          '*.run.app',
          '*.firebaseapp.com',
          '*.google.com',
          '*.googleusercontent.com',
        ],
      },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
