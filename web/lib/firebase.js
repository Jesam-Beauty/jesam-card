import { initializeApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

export const app = getApps()[0] || initializeApp(config);
export const auth = getAuth(app);
export const db = getFirestore(app);
const fns = getFunctions(app, process.env.NEXT_PUBLIC_FUNCTIONS_REGION || 'europe-west1');

/** Call a Cloud Function and return its data. Errors carry a readable message. */
export async function call(name, data) {
  const res = await httpsCallable(fns, name, { timeout: 120000 })(data || {});
  return res.data;
}

export function errText(e) {
  if (!e) return '';
  if (e.code === 'functions/internal' || e.code === 'internal') return 'Something went wrong. Nothing was charged. Please try again.';
  if (e.code === 'auth/invalid-verification-code') return 'That code is wrong. Check the SMS and try again.';
  if (e.code === 'auth/too-many-requests') return 'Too many attempts. Please wait a few minutes.';
  if (e.code === 'auth/invalid-credential' || e.code === 'auth/wrong-password') return 'Email or password is wrong.';
  return e.message || String(e);
}
