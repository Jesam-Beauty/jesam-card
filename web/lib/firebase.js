import { initializeApp, getApps } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator, httpsCallable } from 'firebase/functions';

// Set NEXT_PUBLIC_USE_EMULATORS=true (see .env.emulator) to run against `firebase emulators:start`.
const useEmulators = process.env.NEXT_PUBLIC_USE_EMULATORS === 'true';

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

if (!config.apiKey || !config.projectId) {
  throw new Error('Firebase web config is missing. Copy web/.env.example to web/.env.local and fill in the values from Firebase console › Project settings › Your apps.');
}

const firstLoad = !getApps().length;
export const app = getApps()[0] || initializeApp(config);
export const auth = getAuth(app);
export const db = getFirestore(app);
const fns = getFunctions(app, process.env.NEXT_PUBLIC_FUNCTIONS_REGION || 'europe-west1');

if (useEmulators && firstLoad) {
  const host = typeof window !== 'undefined' ? window.location.hostname : '127.0.0.1';
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
  connectFunctionsEmulator(fns, host, 5001);
}

/** Call a Cloud Function and return its data. Errors carry a readable message. */
export async function call(name, data) {
  const res = await httpsCallable(fns, name, { timeout: 120000 })(data || {});
  return res.data;
}

export function errText(e) {
  if (!e) return '';
  if (e.code === 'functions/internal' || e.code === 'internal') return 'Something went wrong. Nothing was charged. Please try again.';
  if (e.code === 'functions/unavailable' || e.code === 'auth/network-request-failed') return 'Can’t reach Jesam right now. Check your internet connection and try again.';
  if (e.code === 'auth/billing-not-enabled' || e.code === 'auth/operation-not-allowed') return 'Sign-in by SMS isn’t available yet. Please try again later or visit a Jesam Beauty store.';
  if (e.code === 'auth/invalid-phone-number') return 'Enter a valid Nigerian phone number.';
  if (e.code === 'auth/code-expired') return 'That code has expired. Ask for a new one.';
  if (e.code === 'auth/user-disabled') return 'This account has been disabled. Ask the owner.';
  if (typeof e.message === 'string' && e.message.startsWith('REVERIFY: ')) return e.message.slice(10);
  if (e.code === 'auth/invalid-verification-code') return 'That code is wrong. Check the SMS and try again.';
  if (e.code === 'auth/too-many-requests') return 'Too many attempts. Please wait a few minutes.';
  if (e.code === 'auth/invalid-credential' || e.code === 'auth/wrong-password') return 'Email or password is wrong.';
  return e.message || String(e);
}
