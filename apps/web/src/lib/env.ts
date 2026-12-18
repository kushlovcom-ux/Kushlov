const configuredApiUrl = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:5000').replace(
  /\/$/,
  '',
);

// Legacy production builds can still inject the old VPS URL.
const apiUrl = /^https?:\/\/(www\.)?klproind\.com$/i.test(configuredApiUrl)
  ? 'https://kushlov-server.vercel.app'
  : configuredApiUrl;

/** Client-safe environment configuration (all values are public). */
export const clientEnv = {
  apiUrl,
  livekitUrl: process.env.NEXT_PUBLIC_LIVEKIT_URL ?? '',
  siteUrl:
    process.env.NEXT_PUBLIC_SITE_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000'),
  /** Meta Pixel ID (public). Override with NEXT_PUBLIC_META_PIXEL_ID if needed. */
  metaPixelId: process.env.NEXT_PUBLIC_META_PIXEL_ID ?? '2887900641565745',
  firebase: {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? '',
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '',
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? '',
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ?? '',
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '',
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? '',
    measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID ?? '',
  },
};

export const isFirebaseClientConfigured = (): boolean =>
  Boolean(
    clientEnv.firebase.apiKey &&
      clientEnv.firebase.authDomain &&
      clientEnv.firebase.projectId &&
      clientEnv.firebase.appId,
  );

export const API_BASE = `${clientEnv.apiUrl}/api`;
