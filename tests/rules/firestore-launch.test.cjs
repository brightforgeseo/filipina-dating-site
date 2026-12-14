// Launch-readiness rules tests. Synthetic data, local Firestore emulator only.
// Run with: npm run test:rules (see README, "Tests").
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, addDoc, deleteDoc, collection, serverTimestamp, Timestamp } =
  require('node:module').createRequire(require.resolve('@firebase/rules-unit-testing'))('firebase/firestore');

const host = process.env.FIRESTORE_EMULATOR_HOST;
assert.match(host || '', /^(127\.0\.0\.1|localhost):\d+$/, 'Refuse non-local/missing emulator');
const root = path.resolve(__dirname, '../..');
let env;
const db = uid => (uid ? env.authenticatedContext(uid).firestore() : env.unauthenticatedContext().firestore());
const seed = fn => env.withSecurityRulesDisabled(ctx => fn(ctx.firestore()));

before(async () => {
  const [hostname, port] = host.split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-filwest-launch-site',
    firestore: { host: hostname, port: Number(port), rules: fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8') },
  });
});
beforeEach(async () => {
  await env.clearFirestore();
  await seed(async store => {
    await setDoc(doc(store, 'profiles', 'alice'), { name: 'Alice', age: 29, gender: 'female', verified: false });
    await setDoc(doc(store, 'profiles', 'bob'), { name: 'Bob', age: 41, gender: 'male', verified: false });
    await setDoc(doc(store, 'profiles', 'legacy'), { name: 'Legacy', age: 'thirty', verified: false });
    await setDoc(doc(store, 'matches', 'alice_bob'), { user1Id: 'alice', user2Id: 'bob', lastMessage: null });
    await setDoc(doc(store, 'admins', 'moderator'), { enabled: true });
    await setDoc(doc(store, 'bans', 'banned'), { userId: 'banned' });
  });
});
after(async () => { if (env) await env.cleanup(); });

const profile = (uid, target = uid) => doc(db(uid), 'profiles', target);
const webSignupStep1 = { name: 'Cara', age: 24, gender: 'female', verified: false, lastActive: serverTimestamp(), createdAt: serverTimestamp() };

// ---- Profiles: age gate, badges, boosts, other people ----
test('web sign-up payload creates a profile', async () => {
  await assertSucceeds(setDoc(profile('cara'), webSignupStep1, { merge: true }));
});
test('Google sign-up may create a profile before age is known', async () => {
  await assertSucceeds(setDoc(profile('cara'), { name: 'Cara', verified: false, lastActive: serverTimestamp() }, { merge: true }));
});
test('mobile-style profile with null optional fields is accepted', async () => {
  await assertSucceeds(setDoc(profile('cara'), { name: 'Cara', age: 33, location: null, height: null, profileCompleted: true, createdAt: serverTimestamp() }, { merge: true }));
});
for (const age of [17, 0, -3, 121, '25', true]) {
  test(`profile cannot be created with age ${JSON.stringify(age)}`, async () => {
    await assertFails(setDoc(profile('cara'), { ...webSignupStep1, age }));
  });
  test(`existing profile cannot change age to ${JSON.stringify(age)}`, async () => {
    await assertFails(updateDoc(profile('alice'), { age }));
  });
}
test('member can correct age to another adult age and edit other fields', async () => {
  await assertSucceeds(updateDoc(profile('alice'), { age: 30, bio: 'Hello' }));
});
test('older profile with a non-numeric age can still be edited if age is left alone', async () => {
  await assertSucceeds(updateDoc(profile('legacy'), { bio: 'Still here', lastActive: serverTimestamp() }));
});
test('member cannot give themselves the verified badge', async () => {
  await assertFails(setDoc(profile('cara'), { ...webSignupStep1, verified: true }));
  await assertFails(updateDoc(profile('alice'), { verified: true }));
});
test('member cannot give themselves a boost, on update or by re-creating the profile', async () => {
  const future = Timestamp.fromMillis(Date.now() + 86400000);
  await assertFails(updateDoc(profile('alice'), { boostedUntil: future }));
  await assertSucceeds(deleteDoc(profile('alice')));
  await assertFails(setDoc(profile('alice'), { name: 'Alice', age: 29, verified: false, boostedUntil: future }));
});
test('member cannot edit or delete another profile; signed-out visitors read nothing', async () => {
  await assertFails(updateDoc(profile('bob', 'alice'), { bio: 'defaced' }));
  await assertFails(deleteDoc(profile('bob', 'alice')));
  await assertFails(getDoc(profile(null, 'alice')));
});

// ---- Privileged collections ----
test('member cannot make themselves an admin or lift/place a ban', async () => {
  await assertFails(setDoc(doc(db('alice'), 'admins', 'alice'), { enabled: true }));
  await assertFails(setDoc(doc(db('alice'), 'bans', 'bob'), { userId: 'bob' }));
  await assertFails(deleteDoc(doc(db('banned'), 'bans', 'banned')));
});
test('member cannot write coin wallets, credits, boosts, purchases or payout records', async () => {
  await assertFails(setDoc(doc(db('alice'), 'wallets', 'alice'), { coins: 99999 }));
  await assertFails(setDoc(doc(db('alice'), 'credits', 'alice'), { balance: 99999 }));
  await assertFails(setDoc(doc(db('alice'), 'boosts', 'alice'), { boostedUntil: Timestamp.now() }));
  await assertFails(addDoc(collection(db('alice'), 'purchases'), { uid: 'alice', coins: 1200 }));
  await assertFails(addDoc(collection(db('alice'), 'payoutRequests'), { userId: 'alice', coins: 1000, status: 'paid' }));
  await assertFails(setDoc(doc(db('alice'), 'config', 'app'), { paidGiftsEnabled: false }));
});
test('member cannot read the wallet or credits of another member', async () => {
  await seed(store => setDoc(doc(store, 'wallets', 'bob'), { coins: 10 }));
  await assertFails(getDoc(doc(db('alice'), 'wallets', 'bob')));
  await assertFails(getDoc(doc(db('alice'), 'credits', 'bob')));
  await assertSucceeds(getDoc(doc(db('bob'), 'wallets', 'bob')));
});

// ---- Swipes ----
const swipe = (from, to, direction = 'right') => ({ fromUserId: from, toUserId: to, direction, timestamp: serverTimestamp() });
test('member can like, pass and super like', async () => {
  for (const direction of ['left', 'right', 'up']) await assertSucceeds(addDoc(collection(db('alice'), 'swipes'), swipe('alice', 'bob', direction)));
});
test('swipes cannot be forged, aimed at yourself, use unknown directions, or come from banned members', async () => {
  await assertFails(addDoc(collection(db('alice'), 'swipes'), swipe('bob', 'alice')));
  await assertFails(addDoc(collection(db('alice'), 'swipes'), swipe('alice', 'alice')));
  await assertFails(addDoc(collection(db('alice'), 'swipes'), swipe('alice', 'bob', 'sideways')));
  await assertFails(addDoc(collection(db('banned'), 'swipes'), swipe('banned', 'bob')));
});

// ---- Matches ----
const matchDoc = (a, b) => ({ user1Id: a, user2Id: b, user1Name: 'A', user2Name: 'B', user1Photo: '', user2Photo: '', createdAt: serverTimestamp(), lastMessage: null, lastMessageTime: null });
const likeFrom = (from, to) => seed(store => setDoc(doc(store, 'swipes', `${from}_${to}`), { fromUserId: from, toUserId: to, direction: 'right' }));
test('a member who has been liked can create the match under the shared deterministic id', async () => {
  await likeFrom('alice', 'carl');
  await assertSucceeds(setDoc(doc(db('carl'), 'matches', 'alice_carl'), matchDoc('alice', 'carl')));
  // Mixed-case uids sort the same way in the apps (JavaScript) and in rules.
  await likeFrom('alice', 'Zed');
  await assertSucceeds(setDoc(doc(db('Zed'), 'matches', 'Zed_alice'), matchDoc('Zed', 'alice')));
});
test('match cannot be created without the other person\'s like', async () => {
  await assertFails(setDoc(doc(db('carl'), 'matches', 'alice_carl'), matchDoc('alice', 'carl')));
});
test('match cannot be created for two other people, with yourself, or under a made-up id', async () => {
  await likeFrom('alice', 'carl');
  await likeFrom('carl', 'alice');
  await assertFails(setDoc(doc(db('mallory'), 'matches', 'alice_carl'), matchDoc('alice', 'carl')));
  await assertFails(setDoc(doc(db('alice'), 'matches', 'alice_alice'), matchDoc('alice', 'alice')));
  await assertFails(setDoc(doc(db('carl'), 'matches', 'random-id'), matchDoc('alice', 'carl')));
  await assertFails(setDoc(doc(db('carl'), 'matches', 'carl_alice'), matchDoc('carl', 'alice')));
  await assertFails(addDoc(collection(db('carl'), 'matches'), matchDoc('alice', 'carl')));
});
test('banned member cannot create a match', async () => {
  await likeFrom('alice', 'banned');
  await assertFails(setDoc(doc(db('banned'), 'matches', 'alice_banned'), matchDoc('alice', 'banned')));
});
test('blocked member cannot re-create a match with the person who blocked them', async () => {
  await likeFrom('alice', 'carl');
  await seed(store => setDoc(doc(store, 'blocks', 'alice_carl'), { blockerId: 'alice', blockedId: 'carl', blockedUserId: 'carl' }));
  await assertFails(setDoc(doc(db('carl'), 'matches', 'alice_carl'), matchDoc('alice', 'carl')));
});

// ---- Messages ----
const msg = (uid, extra = {}) => ({ matchId: 'alice_bob', senderId: uid, text: 'Hello', type: 'text', timestamp: serverTimestamp(), isRead: false, ...extra });
const messages = uid => collection(db(uid), 'matches', 'alice_bob', 'messages');
test('match members can message each other; photo messages need no text', async () => {
  await assertSucceeds(addDoc(messages('alice'), msg('alice')));
  const photo = msg('bob', { type: 'image', imageUrl: 'https://example.invalid/p.jpg' }); delete photo.text;
  await assertSucceeds(addDoc(messages('bob'), photo));
});
test('outsiders cannot read or write a private conversation', async () => {
  await seed(store => setDoc(doc(store, 'matches', 'alice_bob', 'messages', 'm1'), msg('bob')));
  await assertFails(getDoc(doc(db('mallory'), 'matches', 'alice_bob', 'messages', 'm1')));
  await assertFails(getDoc(doc(db(null), 'matches', 'alice_bob', 'messages', 'm1')));
  await assertFails(addDoc(messages('mallory'), msg('mallory')));
  await assertFails(addDoc(messages('alice'), msg('bob')));
});
test('blocked member cannot keep messaging in a match that still exists', async () => {
  await seed(store => setDoc(doc(store, 'blocks', 'alice_bob'), { blockerId: 'alice', blockedId: 'bob', blockedUserId: 'bob' }));
  await assertFails(addDoc(messages('bob'), msg('bob')));
  // The blocker is not silenced by their own block.
  await assertSucceeds(addDoc(messages('alice'), msg('alice')));
});
test('banned member cannot message', async () => {
  await seed(store => setDoc(doc(store, 'matches', 'alice_banned'), { user1Id: 'alice', user2Id: 'banned' }));
  await assertFails(addDoc(collection(db('banned'), 'matches', 'alice_banned', 'messages'), msg('banned', { matchId: 'alice_banned' })));
});
test('oversized message text is refused', async () => {
  await assertFails(addDoc(messages('alice'), msg('alice', { text: 'x'.repeat(5001) })));
  await assertSucceeds(addDoc(messages('alice'), msg('alice', { text: 'x'.repeat(5000) })));
});

// ---- Calls ----
const call = (caller, callee, matchId = 'alice_bob') => ({ callerId: caller, calleeId: callee, matchId, callerName: 'A', calleeName: 'B', callerPhoto: null, calleePhoto: null, status: 'ringing', createdAt: serverTimestamp() });
test('a match member can ring the other member, and the callee can answer', async () => {
  const ref = await assertSucceeds(addDoc(collection(db('alice'), 'calls'), call('alice', 'bob')));
  await assertSucceeds(updateDoc(doc(db('bob'), 'calls', ref.id), { status: 'active', acceptedAt: serverTimestamp() }));
});
test('nobody can ring a stranger, ring through another match, or forge the caller', async () => {
  await assertFails(addDoc(collection(db('mallory'), 'calls'), call('mallory', 'alice', 'alice_bob')));
  await assertFails(addDoc(collection(db('mallory'), 'calls'), call('mallory', 'alice', 'alice_mallory')));
  await assertFails(addDoc(collection(db('alice'), 'calls'), call('alice', 'carl')));
  await assertFails(addDoc(collection(db('alice'), 'calls'), call('bob', 'alice')));
  const noMatch = call('alice', 'bob'); delete noMatch.matchId;
  await assertFails(addDoc(collection(db('alice'), 'calls'), noMatch));
});
test('blocked member cannot ring the person who blocked them', async () => {
  await seed(store => setDoc(doc(store, 'blocks', 'alice_bob'), { blockerId: 'alice', blockedId: 'bob', blockedUserId: 'bob' }));
  await assertFails(addDoc(collection(db('bob'), 'calls'), call('bob', 'alice')));
});

// ---- Community text limits ----
test('community posts and comments accept normal text and refuse oversized text', async () => {
  const post = { authorId: 'alice', authorName: 'Alice', text: 'Kumusta', groupId: null, createdAt: serverTimestamp() };
  const ref = await assertSucceeds(addDoc(collection(db('alice'), 'posts'), post));
  await assertSucceeds(addDoc(collection(db('alice'), 'posts'), { authorId: 'alice', authorName: 'Alice', imageUrl: 'https://example.invalid/p.jpg', groupId: null, createdAt: serverTimestamp() }));
  await assertFails(addDoc(collection(db('alice'), 'posts'), { ...post, text: 'x'.repeat(5001) }));
  await assertSucceeds(addDoc(collection(db('bob'), 'posts', ref.id, 'comments'), { authorId: 'bob', authorName: 'Bob', text: 'Nice', createdAt: serverTimestamp() }));
  await assertFails(addDoc(collection(db('bob'), 'posts', ref.id, 'comments'), { authorId: 'bob', authorName: 'Bob', text: 'x'.repeat(2001), createdAt: serverTimestamp() }));
  await assertFails(addDoc(collection(db('banned'), 'posts'), { ...post, authorId: 'banned' }));
});
