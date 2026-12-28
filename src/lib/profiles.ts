import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  query,
  where,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import { firebase } from './firebase';

export type Profile = {
  id: string;
  name: string;
  age?: number;
  gender?: 'female' | 'male' | 'other';
  city?: string;
  country?: string;
  bio?: string;
  images?: string[];
  interests?: string[];
  lookingFor?: string;
  occupation?: string;
  education?: string;
  height?: number; // cm
  religion?: string;
  drinking?: string;
  smoking?: string;
  verified?: boolean;
  online?: boolean;
  preferences?: { gender?: 'female' | 'male' | 'all'; ageMin?: number; ageMax?: number; country?: string };
  lastActive?: any;
  createdAt?: any;
  // Fields shared with the mobile app (single Firestore project): mobile
  // stores location as one string and gates login/discovery on
  // profileCompleted. Both apps now write both location shapes.
  location?: string;
  profileCompleted?: boolean;
  targetGender?: 'female' | 'male';
  relationshipIntent?: string;
};

// Location for display: prefer the web city/country pair, fall back to the
// mobile app's single location string.
export function profileLocation(p: Partial<Profile> | null | undefined, countryLabel?: (c: string) => string): string {
  if (!p) return '';
  const parts = [p.city, p.country && countryLabel ? countryLabel(p.country) : p.country].filter(Boolean);
  if (parts.length) return parts.join(', ');
  return p.location || '';
}

export const MIN_AGE = 18;
export const MAX_AGE = 100;

// The age box is free text in the browser, so parse it strictly: whole
// numbers from 18 to 100 only. Anything else is not an adult age.
export function parseAdultAge(value: unknown): number | null {
  const text = typeof value === 'number' ? String(value) : String(value ?? '').trim();
  if (!/^\d{1,3}$/.test(text)) return null;
  const n = Number(text);
  return n >= MIN_AGE && n <= MAX_AGE ? n : null;
}

// A member may only use the app once we hold a name and an adult age. Google
// sign-in creates an account with neither, so those members are sent back to
// finish sign-up first.
export function needsOnboarding(p: Partial<Profile> | null | undefined): boolean {
  if (!p) return true;
  if (!p.name || !String(p.name).trim()) return true;
  return !(typeof p.age === 'number' && p.age >= MIN_AGE);
}

function profileFromDoc(id: string, data: Record<string, any>): Profile {
  // The Firestore document ID is the user's real profile ID. Never allow a
  // persisted `id` field inside the document body to override it, or two
  // different profiles can render/link/swipe as the same person.
  const { id: _ignoredId, lastName: _ignoredSurname, ...profileData } = data;
  return { ...(profileData as any), name: publicName(data, ''), id };
}

// The name other members see: the first name only, never a surname. Older
// app profiles hold "First Last" in `name` and the first name in `firstName`,
// so `firstName` wins when it is there. Same rule as the app (utils/names.ts).
export function publicName(p: { firstName?: unknown; name?: unknown } | null | undefined, fallback = 'Member'): string {
  const first = typeof p?.firstName === 'string' ? p.firstName.trim() : '';
  if (first) return first;
  const name = typeof p?.name === 'string' ? p.name.trim() : '';
  return name || fallback;
}

export async function getProfile(userId: string): Promise<Profile | null> {
  const { db } = firebase();
  const snap = await getDoc(doc(db, 'profiles', userId));
  if (!snap.exists()) return null;
  return profileFromDoc(snap.id, snap.data() as Record<string, any>);
}

export async function saveProfile(userId: string, data: Partial<Profile>) {
  const { db } = firebase();
  const ref = doc(db, 'profiles', userId);
  // Firestore rejects undefined field values, and createdAt must only be
  // written once or edits would reset the original signup date. `id` is route
  // state, not profile data; storing it can corrupt later client-side identity.
  const payload: Record<string, any> = Object.fromEntries(
    Object.entries(data).filter(([k, v]) => k !== 'id' && v !== undefined)
  );
  // The public profile holds a first name only. `firstName` is kept in step
  // because the app reads it first; a surname is never stored here.
  delete payload.lastName;
  if (typeof payload.name === 'string') payload.firstName = payload.name;
  payload.lastActive = serverTimestamp();

  if (!payload.createdAt) {
    const existing = await getDoc(ref);
    if (!existing.exists()) payload.createdAt = serverTimestamp();
  }
  await setDoc(ref, payload, { merge: true });
}

export async function deleteProfile(userId: string) {
  const { db } = firebase();
  await deleteDoc(doc(db, 'profiles', userId));
}

export async function listProfiles(opts: { excludeId?: string; max?: number } = {}): Promise<Profile[]> {
  const { db } = firebase();
  const max = opts.max ?? 25;
  const snap = await getDocs(query(collection(db, 'profiles'), limit(max + (opts.excludeId ? 1 : 0))));
  const out: Profile[] = [];
  snap.forEach((d) => {
    if (opts.excludeId && d.id === opts.excludeId) return;
    out.push(profileFromDoc(d.id, d.data() as Record<string, any>));
  });
  return out.slice(0, max);
}
