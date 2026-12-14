import { collection, deleteDoc, doc, getDocs, query, where } from 'firebase/firestore';
import { deleteObject, listAll, ref as storageRef } from 'firebase/storage';
import { firebase } from './firebase';
import { unmatch } from './blocking';

// Firebase requires a recent login to delete an account; checking up front
// means we never start destroying data only to fail at the auth step.
export function needsReauthForDeletion(): boolean {
  const { auth } = firebase();
  const last = auth.currentUser?.metadata?.lastSignInTime;
  if (!last) return false;
  return Date.now() - new Date(last).getTime() > 4 * 60 * 1000;
}

// Best-effort purge of everything an account owns beyond the profile doc:
// conversations/matches, swipes, posts, follows, group memberships, blocks,
// push tokens, presence, uploaded photos and identity-check files.
// The purgeDeletedUser Cloud Function repeats this server-side (and removes
// what a browser is not allowed to delete) once the login itself is gone.
// Each step is independent — a failure in one never blocks the others.
export async function purgeAccountData(userId: string): Promise<void> {
  const { db, storage } = firebase();

  const matches = await Promise.all([
    getDocs(query(collection(db, 'matches'), where('user1Id', '==', userId))).catch(() => null),
    getDocs(query(collection(db, 'matches'), where('user2Id', '==', userId))).catch(() => null),
  ]);
  for (const snap of matches) {
    if (!snap) continue;
    for (const m of snap.docs) {
      await unmatch(m.id).catch(() => {});
    }
  }

  const swipes = await getDocs(
    query(collection(db, 'swipes'), where('fromUserId', '==', userId))
  ).catch(() => null);
  if (swipes) {
    await Promise.all(swipes.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
  }

  // Community content and connections this member created. Rules let a
  // member delete only their own documents, which is all we touch here.
  const owned: Array<[string, string]> = [
    ['posts', 'authorId'],
    ['follows', 'followerId'],
    ['groupMembers', 'userId'],
    ['blocks', 'blockerId'],
  ];
  for (const [name, field] of owned) {
    const snap = await getDocs(query(collection(db, name), where(field, '==', userId))).catch(() => null);
    if (snap) await Promise.all(snap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
  }

  await deleteDoc(doc(db, 'pushTokens', userId)).catch(() => {});
  await deleteDoc(doc(db, 'presence', userId)).catch(() => {});

  // Photos: both the web and mobile upload paths.
  for (const folder of [`profile_images/${userId}`, `profile-images/${userId}`, `chat_images/${userId}`, `post_media/${userId}`, `verification/${userId}`]) {
    try {
      const listing = await listAll(storageRef(storage, folder));
      await Promise.all(listing.items.map((i) => deleteObject(i).catch(() => {})));
    } catch {}
  }
}
