import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';
import { getFunctions, type Functions } from 'firebase/functions';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';

// App Check proves a request comes from the real website. It is only switched
// on here when a reCAPTCHA v3 site key is set, and it blocks nothing until
// enforcement is turned on in the Firebase console (see README, "App Check").
const APPCHECK_SITE_KEY = (import.meta.env.PUBLIC_APPCHECK_RECAPTCHA_SITE_KEY as string | undefined) || '';

function startAppCheck(app: FirebaseApp) {
  if (!APPCHECK_SITE_KEY || typeof window === 'undefined') return;
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(APPCHECK_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (e) {
    // Never let App Check stop the site from loading.
    console.warn('[FilWest] App Check did not start', e);
  }
}

const fallbackConfig = {
  apiKey: 'AIzaSyC9xZNXi3i1bHEObdOEd4S5E1GPfMj6Slg',
  authDomain: 'filwest.firebaseapp.com',
  projectId: 'filwest',
  storageBucket: 'filwest.firebasestorage.app',
  messagingSenderId: '675978841548',
  appId: '1:675978841548:web:8b80d3351d93c0f1606169',
};

const config = {
  apiKey: import.meta.env.PUBLIC_FIREBASE_API_KEY || fallbackConfig.apiKey,
  authDomain: import.meta.env.PUBLIC_FIREBASE_AUTH_DOMAIN || fallbackConfig.authDomain,
  projectId: import.meta.env.PUBLIC_FIREBASE_PROJECT_ID || fallbackConfig.projectId,
  storageBucket: import.meta.env.PUBLIC_FIREBASE_STORAGE_BUCKET || fallbackConfig.storageBucket,
  messagingSenderId: import.meta.env.PUBLIC_FIREBASE_MESSAGING_SENDER_ID || fallbackConfig.messagingSenderId,
  appId: import.meta.env.PUBLIC_FIREBASE_APP_ID || fallbackConfig.appId,
};

let _app: FirebaseApp | null = null;
let _auth: Auth | null = null;
let _db: Firestore | null = null;
let _storage: FirebaseStorage | null = null;
let _functions: Functions | null = null;

export function firebase() {
  if (!_app) {
    if (!config.apiKey || !config.projectId || !config.appId) {
      // Log loudly — the auth forms catch this error and show a soft message,
      // which makes a missing-config deploy look like a silent failure.
      console.error(
        '[FilWest] Firebase is NOT configured on this deploy. ' +
          'Set the PUBLIC_FIREBASE_* environment variables in Netlify ' +
          '(Site configuration → Environment variables) and trigger a redeploy. See .env.example.'
      );
      throw new Error('firebase-not-configured');
    }
    const fresh = getApps().length === 0;
    _app = fresh ? initializeApp(config) : getApps()[0];
    if (fresh) startAppCheck(_app);
    _auth = getAuth(_app);
    _db = getFirestore(_app);
    _storage = getStorage(_app);
    _functions = getFunctions(_app);
  }
  return { app: _app!, auth: _auth!, db: _db!, storage: _storage!, functions: _functions! };
}
