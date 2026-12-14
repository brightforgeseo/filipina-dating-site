import { doc, getDoc } from 'firebase/firestore';
import { firebase } from './firebase';

export type Membership = 'vip' | 'standard' | null;

// Subscriptions are sold only in the mobile app, through the app stores. The
// website never sells or changes one: it reads the member's record and shows
// the status. Nothing on the website is locked behind it.
// The record is written by the app today, so treat it as a label, not as
// proof of payment, until a server owns it (see JOINT-NEEDS-WEB.md).
export async function getMembership(userId: string): Promise<Membership> {
  try {
    const { db } = firebase();
    const snap = await getDoc(doc(db, 'subscriptions', userId));
    if (!snap.exists()) return null;
    const d = snap.data();
    if (d.vipActive === true) return 'vip';
    if (d.standardActive === true) return 'standard';
    return null;
  } catch {
    return null;
  }
}
