// Launch-readiness Storage rules tests. Synthetic bytes, local emulator only.
// Run with: npm run test:rules (see README, "Tests").
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const req = require('node:module').createRequire(require.resolve('@firebase/rules-unit-testing'));
const { ref, uploadBytes, getBytes, listAll, deleteObject } = req('firebase/storage');
const { doc, setDoc } = req('firebase/firestore');

const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
assert.match(host || '', /^(127\.0\.0\.1|localhost):\d+$/, 'Refuse non-local/missing emulator');
const fsHost = process.env.FIRESTORE_EMULATOR_HOST;
assert.match(fsHost || '', /^(127\.0\.0\.1|localhost):\d+$/, 'Refuse non-local/missing Firestore emulator');
const root = path.resolve(__dirname, '../..');
let env;
const bucket = uid => (uid ? env.authenticatedContext(uid).storage() : env.unauthenticatedContext().storage());
const bytes = (n = 16) => new Uint8Array(n).fill(7);
const jpeg = { contentType: 'image/jpeg' };
const put = (uid, file, data = bytes(), meta = jpeg) => uploadBytes(ref(bucket(uid), file), data, meta);
const seed = (file, meta = jpeg) => env.withSecurityRulesDisabled(ctx => uploadBytes(ref(ctx.storage(), file), bytes(), meta));

before(async () => {
  const [hostname, port] = host.split(':');
  env = await initializeTestEnvironment({
    // Chat media rules look the match up in Firestore, which only works
    // inside the project the emulators were started for.
    projectId: process.env.GCLOUD_PROJECT || 'demo-filwest-site',
    firestore: { host: fsHost.split(':')[0], port: Number(fsHost.split(':')[1]), rules: fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8') },
    storage: { host: hostname, port: Number(port), rules: fs.readFileSync(path.join(root, 'storage.rules'), 'utf8') },
  });
});
beforeEach(async () => {
  await env.clearStorage();
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'matches', 'alice_bob'), { user1Id: 'alice', user2Id: 'bob' }));
});
after(async () => { if (env) await env.cleanup(); });

// ---- Profile photos ----
test('member uploads own profile photo; others cannot write into the folder', async () => {
  await assertSucceeds(put('alice', 'profile_images/alice/1.jpg'));
  await assertFails(put('bob', 'profile_images/alice/2.jpg'));
  await assertFails(put(null, 'profile_images/alice/3.jpg'));
});
test('profile photo must be an image of 5 MB or less', async () => {
  await assertFails(put('alice', 'profile_images/alice/a.html', bytes(), { contentType: 'text/html' }));
  await assertFails(put('alice', 'profile_images/alice/big.jpg', bytes(5 * 1024 * 1024 + 1)));
});
test('web profile photos are for signed-in members only', async () => {
  await seed('profile_images/alice/1.jpg');
  await assertSucceeds(getBytes(ref(bucket('bob'), 'profile_images/alice/1.jpg')));
  await assertFails(getBytes(ref(bucket(null), 'profile_images/alice/1.jpg')));
});
test('mobile profile photo opens by link, but signed-out visitors cannot list the folder', async () => {
  await seed('profile-images/alice/1.jpg');
  await assertSucceeds(getBytes(ref(bucket(null), 'profile-images/alice/1.jpg')));
  await assertFails(listAll(ref(bucket(null), 'profile-images/alice')));
  await assertSucceeds(listAll(ref(bucket('alice'), 'profile-images/alice')));
});
test('member can delete own photos (account deletion); nobody else can', async () => {
  await seed('profile_images/alice/1.jpg');
  await assertFails(deleteObject(ref(bucket('bob'), 'profile_images/alice/1.jpg')));
  await assertSucceeds(deleteObject(ref(bucket('alice'), 'profile_images/alice/1.jpg')));
});

// ---- Private chat photos (web) ----
test('sender can upload, read back and list own chat photos', async () => {
  await assertSucceeds(put('alice', 'chat_images/alice/1.jpg'));
  await assertSucceeds(getBytes(ref(bucket('alice'), 'chat_images/alice/1.jpg')));
  await assertSucceeds(listAll(ref(bucket('alice'), 'chat_images/alice')));
});
test('another member cannot browse or fetch private chat photos', async () => {
  await seed('chat_images/alice/1.jpg');
  await assertFails(listAll(ref(bucket('mallory'), 'chat_images/alice')));
  await assertFails(getBytes(ref(bucket('mallory'), 'chat_images/alice/1.jpg')));
  await assertFails(getBytes(ref(bucket(null), 'chat_images/alice/1.jpg')));
});

// ---- Shared chat media (web video + mobile) ----
test('a member of the match can add chat media and read it back', async () => {
  await assertSucceeds(put('alice', 'chat-media/alice_bob/1.jpg'));
  await assertSucceeds(put('alice', 'chat-media/alice_bob/2.mp4', bytes(), { contentType: 'video/mp4' }));
  await assertSucceeds(getBytes(ref(bucket('alice'), 'chat-media/alice_bob/1.jpg')));
  await assertSucceeds(getBytes(ref(bucket('bob'), 'chat-media/alice_bob/1.jpg')));
});
test('someone outside the match cannot add or open its chat media', async () => {
  await seed('chat-media/alice_bob/1.jpg');
  await assertFails(put('mallory', 'chat-media/alice_bob/9.jpg'));
  await assertFails(getBytes(ref(bucket('mallory'), 'chat-media/alice_bob/1.jpg')));
});
test('chat media folders cannot be listed, so one chat cannot be browsed from another', async () => {
  await seed('chat-media/alice_bob/1.jpg');
  await assertFails(listAll(ref(bucket('mallory'), 'chat-media/alice_bob')));
  await assertFails(listAll(ref(bucket('alice'), 'chat-media/alice_bob')));
  await assertFails(getBytes(ref(bucket(null), 'chat-media/alice_bob/1.jpg')));
});
test('existing chat media cannot be overwritten or deleted by another member', async () => {
  await seed('chat-media/alice_bob/1.jpg');
  await assertFails(put('mallory', 'chat-media/alice_bob/1.jpg'));
  await assertFails(deleteObject(ref(bucket('mallory'), 'chat-media/alice_bob/1.jpg')));
});
test('chat media must be an image or video, and signed-out uploads are refused', async () => {
  await assertFails(put('alice', 'chat-media/alice_bob/x.html', bytes(), { contentType: 'text/html' }));
  await assertFails(put(null, 'chat-media/alice_bob/2.jpg'));
});

// ---- Identity documents ----
test('verification evidence is readable only by its owner', async () => {
  await assertSucceeds(put('alice', 'verification/alice/idFront-1.jpg'));
  await assertSucceeds(getBytes(ref(bucket('alice'), 'verification/alice/idFront-1.jpg')));
  await assertFails(getBytes(ref(bucket('mallory'), 'verification/alice/idFront-1.jpg')));
  await assertFails(listAll(ref(bucket('mallory'), 'verification/alice')));
  await assertFails(getBytes(ref(bucket(null), 'verification/alice/idFront-1.jpg')));
  await assertFails(put('mallory', 'verification/alice/idFront-2.jpg'));
});
test('owner can delete own verification evidence (account deletion)', async () => {
  await seed('verification/alice/selfie-1.jpg');
  await assertSucceeds(deleteObject(ref(bucket('alice'), 'verification/alice/selfie-1.jpg')));
});

// ---- Everything else ----
test('unknown paths are closed', async () => {
  await assertFails(put('alice', 'anything/else.jpg'));
  await assertFails(getBytes(ref(bucket('alice'), 'anything/else.jpg')));
});
