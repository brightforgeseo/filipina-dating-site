import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { firebase } from './firebase';
import { publicName, type Profile } from './profiles';
import { deterministicMatchId } from './matchIds';

export type SwipeDirection = 'left' | 'right' | 'up';

// Free members get 1 Super Like a day (Plus raises this in the mobile app).
export const FREE_SUPER_LIKES_PER_DAY = 1;

export type Match = {
  id: string;
  user1Id: string;
  user2Id: string;
  user1Name: string;
  user2Name: string;
  user1Photo: string;
  user2Photo: string;
  createdAt: any;
  lastMessage?: string;
  lastMessageTime?: any;
};

// How long to wait for the server to make the match after a mutual like.
const MATCH_WAIT_MS = 6000;
const MATCH_POLL_MS = 600;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function swipeId(fromUserId: string, toUserId: string): string {
  return `${fromUserId}_${toUserId}`;
}

/**
 * Record a pass, like or Super Like.
 *
 * The like is stored under the fixed id {from}_{to} (same as the app), so
 * swiping the same person again replaces the earlier choice. The website does
 * not create matches: when both people have liked each other the server makes
 * the match (and enforces the Super Like allowance). We only wait a few
 * seconds for it to appear so the "It's a match" moment can be shown; if it
 * takes longer, the match still turns up in Messages with a notification.
 */
export async function recordSwipe(
  fromUserId: string,
  toUserId: string,
  direction: SwipeDirection
): Promise<{ matched: boolean; matchedName?: string }> {
  const { db } = firebase();
  await setDoc(doc(db, 'swipes', swipeId(fromUserId, toUserId)), {
    fromUserId,
    toUserId,
    direction,
    timestamp: serverTimestamp(),
  });

  if (direction !== 'right' && direction !== 'up') return { matched: false };

  // Has the other person already liked us? (We may read likes aimed at us.)
  const reciprocal = await getDocs(
    query(
      collection(db, 'swipes'),
      where('fromUserId', '==', toUserId),
      where('toUserId', '==', fromUserId),
      where('direction', 'in', ['right', 'up'])
    )
  ).catch(() => null);
  if (!reciprocal || reciprocal.empty) return { matched: false };

  const deadline = Date.now() + MATCH_WAIT_MS;
  for (;;) {
    const existing = await findExistingMatch(fromUserId, toUserId).catch(() => null);
    if (existing) {
      const other = await getDoc(doc(db, 'profiles', toUserId)).catch(() => null);
      const stored = existing.user1Id === fromUserId ? existing.user2Name : existing.user1Name;
      return { matched: true, matchedName: publicName(other?.data() as any, stored || '') || undefined };
    }
    if (Date.now() >= deadline) return { matched: false };
    await sleep(MATCH_POLL_MS);
  }
}

export async function getSwipedIds(userId: string): Promise<Set<string>> {
  const { db } = firebase();
  const snap = await getDocs(query(collection(db, 'swipes'), where('fromUserId', '==', userId)));
  const ids = new Set<string>();
  snap.forEach((d) => ids.add((d.data() as any).toUserId));
  return ids;
}

async function findExistingMatch(a: string, b: string): Promise<Match | null> {
  const { db } = firebase();
  const deterministic = await getDoc(doc(db, 'matches', deterministicMatchId(a, b)));
  if (deterministic.exists()) {
    return { id: deterministic.id, ...(deterministic.data() as any) } as Match;
  }

  const [s1, s2] = await Promise.all([
    getDocs(query(collection(db, 'matches'), where('user1Id', '==', a), where('user2Id', '==', b))),
    getDocs(query(collection(db, 'matches'), where('user1Id', '==', b), where('user2Id', '==', a))),
  ]);
  const first = s1.docs[0] || s2.docs[0];
  return first ? ({ id: first.id, ...(first.data() as any) } as Match) : null;
}

export type Liker = { profile: Profile; superLike: boolean };

// People who liked (or Super Liked) this user, newest distinct liker first.
export async function getLikers(userId: string): Promise<Liker[]> {
  const { db } = firebase();
  const snap = await getDocs(
    query(
      collection(db, 'swipes'),
      where('toUserId', '==', userId),
      where('direction', 'in', ['right', 'up'])
    )
  );
  const byUser = new Map<string, boolean>();
  snap.forEach((d) => {
    const s = d.data() as any;
    byUser.set(s.fromUserId, (byUser.get(s.fromUserId) ?? false) || s.direction === 'up');
  });
  const docs = await Promise.all([...byUser.keys()].map((id) => getDoc(doc(db, 'profiles', id))));
  const out: Liker[] = [];
  docs.forEach((p) => {
    if (!p.exists()) return;
    const { id: _ignoredId, ...profileData } = p.data() as any;
    delete profileData.lastName;
    out.push({ profile: { ...profileData, name: publicName(profileData, ''), id: p.id }, superLike: byUser.get(p.id) ?? false });
  });
  return out;
}

export async function getTodaySuperLikeCount(userId: string): Promise<number> {
  const { db } = firebase();
  const snap = await getDocs(
    query(collection(db, 'swipes'), where('fromUserId', '==', userId), where('direction', '==', 'up'))
  );
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  let n = 0;
  snap.forEach((d) => {
    const t = (d.data() as any).timestamp;
    if (t?.seconds && t.seconds * 1000 >= startOfDay.getTime()) n++;
  });
  return n;
}
