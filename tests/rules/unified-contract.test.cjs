// Tests for the one set of rules shared by the website and the mobile app.
// This file is kept identical in both repos. Synthetic data, local emulators
// only (`npm run test:rules`). Without the emulators it reports "skipped".
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fsHost = process.env.FIRESTORE_EMULATOR_HOST;
const stHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
if (!fsHost || !stHost) {
  test('unified rules contract (needs the emulators: npm run test:rules)', { skip: 'emulator hosts are not set' }, () => {});
  return;
}
for (const h of [fsHost, stHost]) assert.match(h, /^(127\.0\.0\.1|localhost):\d+$/, 'Refuse a non-local emulator');

const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const req = require('node:module').createRequire(require.resolve('@firebase/rules-unit-testing'));
const { doc, getDoc, setDoc, updateDoc, addDoc, deleteDoc, collection, serverTimestamp } = req('firebase/firestore');
const { ref, uploadBytes, getBytes, listAll, deleteObject } = req('firebase/storage');

// The rules sit at the repo root on the website and under firebase/ in the app.
const rulesFile = (name) => {
  for (const dir of ['../..', '../firebase', '..']) {
    const p = path.resolve(__dirname, dir, name);
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  }
  throw new Error(`cannot find ${name}`);
};

let env;
const PASSWORD_UNCONFIRMED = { email: 'new@example.invalid', email_verified: false, firebase: { sign_in_provider: 'password' } };
const PASSWORD_CONFIRMED = { email: 'ok@example.invalid', email_verified: true, firebase: { sign_in_provider: 'password' } };
const GOOGLE = { email: 'g@example.invalid', email_verified: false, firebase: { sign_in_provider: 'google.com' } };
const db = (uid, token) => env.authenticatedContext(uid, token).firestore();
const bucket = (uid) => (uid ? env.authenticatedContext(uid).storage() : env.unauthenticatedContext().storage());
const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
const jpeg = { contentType: 'image/jpeg' };
const bytes = new Uint8Array([1, 2, 3, 4]);

before(async () => {
  const [fh, fp] = fsHost.split(':');
  const [sh, sp] = stHost.split(':');
  env = await initializeTestEnvironment({
    // Storage rules look matches up in Firestore, which only works inside the
    // project the emulators were started for.
    projectId: process.env.GCLOUD_PROJECT || 'demo-filwest-unified',
    firestore: { host: fh, port: Number(fp), rules: rulesFile('firestore.rules') },
    storage: { host: sh, port: Number(sp), rules: rulesFile('storage.rules') },
  });
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await seed(async (s) => {
    await setDoc(doc(s, 'profiles', 'alice'), { name: 'Alice', age: 29, gender: 'female' });
    await setDoc(doc(s, 'profiles', 'bob'), { name: 'Bob', age: 41, gender: 'male' });
    await setDoc(doc(s, 'matches', 'alice_bob'), { user1Id: 'alice', user2Id: 'bob', lastMessage: null });
    await setDoc(doc(s, 'bans', 'banned'), { userId: 'banned' });
  });
});
after(async () => { if (env) await env.cleanup(); });

const like = (from, to, direction = 'right') => ({ fromUserId: from, toUserId: to, direction, timestamp: serverTimestamp() });
const matchDoc = (a, b) => ({ user1Id: a, user2Id: b, user1Name: 'A', user2Name: 'B', user1Photo: '', user2Photo: '', createdAt: serverTimestamp(), lastMessage: null, lastMessageTime: null });
const msg = (uid) => ({ matchId: 'alice_bob', senderId: uid, text: 'Hello', type: 'text', timestamp: serverTimestamp(), isRead: false });
const call = (from, to) => ({ callerId: from, calleeId: to, matchId: 'alice_bob', callerName: 'A', calleeName: 'B', status: 'ringing', createdAt: serverTimestamp() });
const emailSwitch = (on) => seed((s) => setDoc(doc(s, 'config', 'app'), { emailVerifiedEnforced: on }));

// ---- Likes under the fixed id ----
test('a like is stored under {from}_{to} and can be rewritten, but never re-aimed', async () => {
  const ref_ = doc(db('alice'), 'swipes', 'alice_carl');
  await assertSucceeds(setDoc(ref_, like('alice', 'carl', 'left')));
  await assertSucceeds(setDoc(ref_, like('alice', 'carl', 'right')));
  await assertFails(setDoc(ref_, like('alice', 'dave', 'right')));
  await assertFails(setDoc(doc(db('alice'), 'swipes', 'bob_alice'), like('bob', 'alice')));
});
test('a banned member cannot like, or change an earlier pass into a like', async () => {
  await seed((s) => setDoc(doc(s, 'swipes', 'banned_alice'), like('banned', 'alice', 'left')));
  await assertFails(setDoc(doc(db('banned'), 'swipes', 'banned_bob'), like('banned', 'bob')));
  await assertFails(setDoc(doc(db('banned'), 'swipes', 'banned_alice'), like('banned', 'alice', 'right')));
});

// ---- Matches ----
test('a member can only create a match after the other person liked them under the fixed id', async () => {
  await assertFails(setDoc(doc(db('carl'), 'matches', 'alice_carl'), matchDoc('alice', 'carl')));
  await seed((s) => addDoc(collection(s, 'swipes'), like('alice', 'carl')));
  await assertFails(setDoc(doc(db('carl'), 'matches', 'alice_carl'), matchDoc('alice', 'carl')));
  await seed((s) => setDoc(doc(s, 'swipes', 'alice_carl'), like('alice', 'carl')));
  await assertSucceeds(setDoc(doc(db('carl'), 'matches', 'alice_carl'), matchDoc('alice', 'carl')));
});
test('a pass is not a like, and the match id must be the two ids in order', async () => {
  await seed(async (s) => {
    await setDoc(doc(s, 'swipes', 'alice_carl'), like('alice', 'carl', 'left'));
    await setDoc(doc(s, 'swipes', 'alice_dave'), like('alice', 'dave'));
  });
  await assertFails(setDoc(doc(db('carl'), 'matches', 'alice_carl'), matchDoc('alice', 'carl')));
  await assertFails(setDoc(doc(db('dave'), 'matches', 'dave_alice'), matchDoc('dave', 'alice')));
  await assertFails(setDoc(doc(db('mallory'), 'matches', 'alice_dave'), matchDoc('alice', 'dave')));
});
test('no match with someone who has blocked you, or for a banned member, even with a like', async () => {
  await seed(async (s) => {
    await setDoc(doc(s, 'swipes', 'alice_carl'), like('alice', 'carl'));
    await setDoc(doc(s, 'blocks', 'alice_carl'), { blockerId: 'alice', blockedId: 'carl', blockedUserId: 'carl' });
    await setDoc(doc(s, 'swipes', 'alice_banned'), like('alice', 'banned'));
  });
  await assertFails(setDoc(doc(db('carl'), 'matches', 'alice_carl'), matchDoc('alice', 'carl')));
  await assertFails(setDoc(doc(db('banned'), 'matches', 'alice_banned'), matchDoc('alice', 'banned')));
});
test('looking up a match that does not exist yet is not an error', async () => {
  const snap = await assertSucceeds(getDoc(doc(db('alice'), 'matches', 'alice_zed')));
  assert.equal(snap.exists(), false);
});

// ---- Records only the server writes ----
test('a member cannot write their own subscription, credits or app settings', async () => {
  await assertFails(setDoc(doc(db('bob'), 'subscriptions', 'bob'), { userId: 'bob', standardActive: true, vipActive: true, source: 'revenuecat-webhook' }));
  await assertFails(setDoc(doc(db('bob'), 'credits', 'bob'), { balance: 999 }));
  await assertFails(setDoc(doc(db('bob'), 'config', 'app'), { paywallEnforced: false, emailVerifiedEnforced: false }));
  await assertSucceeds(getDoc(doc(db('bob'), 'subscriptions', 'bob')));
  await assertFails(getDoc(doc(db('alice'), 'subscriptions', 'bob')));
});
test('with no settings stored, the paywall and the email check are both off', async () => {
  await assertSucceeds(setDoc(doc(db('bob', PASSWORD_UNCONFIRMED), 'swipes', 'bob_carl'), like('bob', 'carl')));
  await assertSucceeds(addDoc(collection(db('bob', PASSWORD_UNCONFIRMED), 'matches', 'alice_bob', 'messages'), msg('bob')));
  await assertSucceeds(addDoc(collection(db('bob', PASSWORD_UNCONFIRMED), 'calls'), call('bob', 'alice')));
});

// ---- Email confirmation switch ----
test('email check switched off explicitly: unconfirmed password accounts carry on as before', async () => {
  await emailSwitch(false);
  await assertSucceeds(setDoc(doc(db('bob', PASSWORD_UNCONFIRMED), 'swipes', 'bob_carl'), like('bob', 'carl')));
  await assertSucceeds(addDoc(collection(db('bob', PASSWORD_UNCONFIRMED), 'posts'), { authorId: 'bob', text: 'Hi', groupId: null }));
});
test('email check on: an unconfirmed password account cannot like, match, message, call or post', async () => {
  await emailSwitch(true);
  await seed((s) => setDoc(doc(s, 'swipes', 'alice_carl'), like('alice', 'carl')));
  const bob = db('bob', PASSWORD_UNCONFIRMED);
  await assertFails(setDoc(doc(bob, 'swipes', 'bob_carl'), like('bob', 'carl')));
  await assertFails(setDoc(doc(bob, 'swipes', 'bob_carl'), like('bob', 'carl', 'up')));
  await assertFails(setDoc(doc(db('carl', PASSWORD_UNCONFIRMED), 'matches', 'alice_carl'), matchDoc('alice', 'carl')));
  await assertFails(addDoc(collection(bob, 'matches', 'alice_bob', 'messages'), msg('bob')));
  await assertFails(addDoc(collection(bob, 'calls'), call('bob', 'alice')));
  await assertFails(addDoc(collection(bob, 'posts'), { authorId: 'bob', text: 'Hi', groupId: null }));
});
test('email check on: the same account can still set up a profile, pass, read, block and report', async () => {
  await emailSwitch(true);
  const cara = db('cara', PASSWORD_UNCONFIRMED);
  await assertSucceeds(setDoc(doc(cara, 'profiles', 'cara'), { name: 'Cara', age: 24, gender: 'female', verified: false }));
  await assertSucceeds(setDoc(doc(cara, 'profiles', 'cara', 'private', 'details'), { lastName: 'Example' }));
  await assertSucceeds(setDoc(doc(cara, 'swipes', 'cara_bob'), like('cara', 'bob', 'left')));
  await assertSucceeds(getDoc(doc(cara, 'profiles', 'alice')));
  await assertSucceeds(setDoc(doc(cara, 'blocks', 'cara_bob'), { blockerId: 'cara', blockedId: 'bob', blockedUserId: 'bob' }));
  await assertSucceeds(addDoc(collection(cara, 'reports'), { reporterId: 'cara', targetId: 'bob', reason: 'fake', category: 'fake_profile', status: 'open', source: 'web', createdAt: serverTimestamp() }));
});
test('email check on: confirmed password accounts and Google or Apple sign-ins are not held back', async () => {
  await emailSwitch(true);
  await assertSucceeds(setDoc(doc(db('bob', PASSWORD_CONFIRMED), 'swipes', 'bob_carl'), like('bob', 'carl')));
  await assertSucceeds(addDoc(collection(db('bob', PASSWORD_CONFIRMED), 'matches', 'alice_bob', 'messages'), msg('bob')));
  await assertSucceeds(setDoc(doc(db('alice', GOOGLE), 'swipes', 'alice_carl'), like('alice', 'carl')));
  await assertSucceeds(addDoc(collection(db('alice', GOOGLE), 'calls'), call('alice', 'bob')));
});
test('email check on: a sign-in with no provider details is let through, not locked out', async () => {
  await emailSwitch(true);
  await assertSucceeds(setDoc(doc(db('alice'), 'swipes', 'alice_carl'), like('alice', 'carl')));
  await assertSucceeds(addDoc(collection(db('alice', { email_verified: false }), 'matches', 'alice_bob', 'messages'), msg('alice')));
});

// ---- Names ----
test('the surname record is private to its owner', async () => {
  await seed((s) => setDoc(doc(s, 'profiles', 'alice', 'private', 'details'), { lastName: 'Example' }));
  await assertSucceeds(getDoc(doc(db('alice'), 'profiles', 'alice', 'private', 'details')));
  await assertFails(getDoc(doc(db('bob'), 'profiles', 'alice', 'private', 'details')));
});

// ---- Reports ----
test('both clients send the same report shape; long details and other statuses are refused', async () => {
  const base = { reporterId: 'alice', targetId: 'bob', reportedUserId: 'bob', reason: 'money', category: 'scam', details: 'Asked for money', status: 'open', createdAt: serverTimestamp(), timestamp: serverTimestamp() };
  await assertSucceeds(addDoc(collection(db('alice'), 'reports'), { ...base, source: 'web' }));
  await assertSucceeds(addDoc(collection(db('alice'), 'reports'), { ...base, source: 'mobile' }));
  await assertFails(addDoc(collection(db('alice'), 'reports'), { ...base, details: 'x'.repeat(2001) }));
  await assertFails(addDoc(collection(db('alice'), 'reports'), { ...base, status: 'resolved' }));
  await assertFails(addDoc(collection(db('alice'), 'reports'), { ...base, reporterId: 'bob' }));
});

// ---- Posts and comments ----
test('posts and comments have a length limit', async () => {
  await assertFails(addDoc(collection(db('alice'), 'posts'), { authorId: 'alice', text: 'x'.repeat(5001), groupId: null }));
  const post = await assertSucceeds(addDoc(collection(db('alice'), 'posts'), { authorId: 'alice', text: 'Hello', groupId: null }));
  await assertFails(addDoc(collection(db('bob'), 'posts', post.id, 'comments'), { authorId: 'bob', text: 'x'.repeat(2001) }));
  await assertSucceeds(addDoc(collection(db('bob'), 'posts', post.id, 'comments'), { authorId: 'bob', text: 'Nice' }));
});

// ---- Storage ----
test('chat media: only the two people in the match can add or open a file', async () => {
  await assertSucceeds(uploadBytes(ref(bucket('alice'), 'chat-media/alice_bob/unified-a.jpg'), bytes, jpeg));
  await assertSucceeds(getBytes(ref(bucket('bob'), 'chat-media/alice_bob/unified-a.jpg')));
  await assertFails(getBytes(ref(bucket('mallory'), 'chat-media/alice_bob/unified-a.jpg')));
  await assertFails(uploadBytes(ref(bucket('mallory'), 'chat-media/alice_bob/unified-b.jpg'), bytes, jpeg));
  await assertFails(getBytes(ref(bucket(null), 'chat-media/alice_bob/unified-a.jpg')));
});
test('chat media is write-once and cannot be listed, even by the two members', async () => {
  await assertSucceeds(uploadBytes(ref(bucket('alice'), 'chat-media/alice_bob/unified-once.jpg'), bytes, jpeg));
  await assertFails(uploadBytes(ref(bucket('bob'), 'chat-media/alice_bob/unified-once.jpg'), bytes, jpeg));
  await assertFails(deleteObject(ref(bucket('bob'), 'chat-media/alice_bob/unified-once.jpg')));
  await assertFails(listAll(ref(bucket('alice'), 'chat-media/alice_bob')));
});
test('website chat photos and app photo folders are not open to other members', async () => {
  await assertSucceeds(uploadBytes(ref(bucket('alice'), 'chat_images/alice/1.jpg'), bytes, jpeg));
  await assertFails(getBytes(ref(bucket('bob'), 'chat_images/alice/1.jpg')));
  await assertSucceeds(uploadBytes(ref(bucket('alice'), 'profile-images/alice/1.jpg'), bytes, jpeg));
  await assertSucceeds(getBytes(ref(bucket(null), 'profile-images/alice/1.jpg')));
  await assertFails(listAll(ref(bucket('bob'), 'profile-images/alice')));
  await assertSucceeds(listAll(ref(bucket('alice'), 'profile-images/alice')));
});
