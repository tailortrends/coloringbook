/**
 * Public Firebase web config for project tmcb-a3907.
 * These NEXT_PUBLIC_* values are client identifiers, not server secrets.
 * The storefront does not load the Firebase JS SDK unless analytics is explicitly enabled later.
 */
export function getFirebasePublicConfig() {
  return {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "",
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "",
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "",
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "",
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "",
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "",
    measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID || "",
  };
}

export function isFirebasePublicConfigPresent(): boolean {
  const config = getFirebasePublicConfig();
  return Boolean(config.apiKey && config.projectId && config.appId);
}
