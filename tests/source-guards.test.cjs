// Launch guards that need no browser or emulator: the 18+ age check, the
// finish-your-profile gate, and the sign-up consent wording in every language.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// Load a TypeScript module with its imports stubbed out; only pure helpers are called.
function load(file) {
  const exports = {};
  const stub = new Proxy(() => stub, { get: () => stub });
  const js = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(js, { exports, require: () => stub });
  return exports;
}
const dict = lang => load(`src/i18n/${lang}.ts`)[lang];

test('only whole ages from 18 to 100 count as adult', () => {
  const { parseAdultAge } = load('src/lib/profiles.ts');
  for (const ok of ['18', ' 18 ', '42', '100', 18, 65]) assert.equal(parseAdultAge(ok), Number(String(ok).trim()), String(ok));
  for (const bad of ['', ' ', '17', '0', '-18', '101', '18.5', '1e2', '18abc', 'eighteen', null, undefined, 17, NaN, '0x12', '180']) {
    assert.equal(parseAdultAge(bad), null, String(bad));
  }
});

test('members without a name or an adult age are sent to finish sign-up', () => {
  const { needsOnboarding } = load('src/lib/profiles.ts');
  assert.equal(needsOnboarding(null), true);
  assert.equal(needsOnboarding({ name: 'Ana' }), true);
  assert.equal(needsOnboarding({ name: 'Ana', age: 17 }), true);
  assert.equal(needsOnboarding({ name: 'Ana', age: '25' }), true);
  assert.equal(needsOnboarding({ name: '  ', age: 25 }), true);
  assert.equal(needsOnboarding({ name: 'Ana', age: 18 }), false);
});

test('sign-up checks age and consent before an account is created', () => {
  const wizard = read('src/components/auth/SignupWizard.tsx');
  assert.doesNotMatch(wizard, /Number\(age\)/, 'age must go through parseAdultAge');
  const submit1 = wizard.slice(wizard.indexOf('const submit1'), wizard.indexOf('const submit2'));
  assert.ok(submit1.indexOf('parseAdultAge(age)') < submit1.indexOf('signUpEmail('), 'age checked before the account exists');
  assert.ok(submit1.indexOf('S.agreeError') < submit1.indexOf('signUpEmail('), 'consent checked before the account exists');
  const google = wizard.slice(wizard.indexOf('const googleSignup'));
  assert.ok(google.indexOf('S.agreeError') < google.indexOf('signInGoogle('), 'consent checked before Google sign-up');
  assert.match(wizard, /href="\/terms\/"/);
  assert.match(wizard, /href="\/privacy\/"/);
  assert.doesNotMatch(wizard, /checked=\{true\}|defaultChecked/, 'consent box is never pre-ticked');
});

test('every app screen that shows other members runs the profile gate', () => {
  for (const name of ['Browse', 'ForYou', 'Likes', 'Chat', 'Community', 'Live', 'Search']) {
    assert.match(read(`src/components/app/${name}.tsx`), /useProfileGate\(user, loading\)/, name);
  }
});

for (const lang of ['en', 'tl', 'ceb']) {
  test(`${lang}: sign-up has the 18+ and consent wording, with no em dashes`, () => {
    const s = dict(lang).auth.signup;
    for (const key of ['ageError', 'agreeA', 'agreeTerms', 'agreeB', 'agreePrivacy', 'agreeC', 'agreeError']) {
      assert.equal(typeof s[key], 'string', key);
      assert.doesNotMatch(s[key], /—/, key);
    }
    assert.match(s.ageError + s.agreeA, /18/);
  });
}

test('account deletion also clears identity-check files and community content', () => {
  const account = read('src/lib/account.ts');
  for (const needle of ['verification/${userId}', "'posts'", "'follows'", "'groupMembers'", "'blocks'"]) assert.ok(account.includes(needle), needle);
});

// ---- Launch defaults: coins off, email confirmed first, no web paywall ----
test('coins are off unless PUBLIC_COINS_ENABLED is exactly "true"', () => {
  assert.match(read('src/lib/features.ts'), /COINS_ENABLED = import\.meta\.env\.PUBLIC_COINS_ENABLED === 'true'/);
  const wallet = read('src/lib/wallet.ts');
  const paid = wallet.slice(wallet.indexOf('export async function isPaidGiftsEnabled'));
  assert.ok(paid.indexOf('if (!COINS_ENABLED) return false;') < paid.indexOf('firebase()'), 'site flag is checked before Firestore');
  assert.match(wallet, /startCoinCheckout[\s\S]{0,120}coins-disabled/);
  assert.match(read('src/lib/boost.ts'), /activateBoost[\s\S]{0,120}coins-disabled/);
  const browse = read('src/components/app/Browse.tsx');
  assert.match(browse, /\{COINS_ENABLED && \(\s*<button\s+onClick=\{\(\) => setBoostOpen\(true\)\}/);
  assert.match(browse, /\{COINS_ENABLED && boostOpen && \(/);
  assert.match(read('.env.example'), /^PUBLIC_COINS_ENABLED=false$/m);
});
test('every coin screen opens only through the paid-mode switch', () => {
  // Wallet chip, buy dialog and coin prices all hang off paidMode, which the flag forces to false.
  const community = read('src/components/app/Community.tsx');
  assert.match(community, /\{paidMode && \(\s*<>\s*<button\s+onClick=\{\(\) => setShowBuy\(true\)\}/);
  assert.equal((community.match(/setShowBuy\(true\)/g) || []).length <= 3, true);
  for (const name of ['Community', 'Live', 'ProfileView', 'ForYou']) {
    assert.match(read(`src/components/app/${name}.tsx`), /isPaidGiftsEnabled\(\)\.then/, name);
  }
});
test('every app screen waits for a confirmed email address', () => {
  for (const name of ['Browse', 'ForYou', 'Likes', 'Chat', 'Community', 'Live', 'ProfileView', 'Search', 'Verify']) {
    assert.match(read(`src/components/app/${name}.tsx`), /needsEmailVerification\(user\)\) return <VerifyEmail user=\{user\} \/>/, name);
  }
});
test('verify-email screen has a resend cooldown and checks by itself', () => {
  const screen = read('src/components/app/VerifyEmail.tsx');
  assert.match(screen, /RESEND_COOLDOWN_SECONDS = 60/);
  assert.match(screen, /disabled=\{busy \|\| wait > 0\}/);
  assert.match(screen, /if \(busy \|\| secondsLeft\(\) > 0\) return;/);
  assert.match(screen, /setInterval\(quietCheck, 5000\)/);
  for (const lang of ['en', 'tl', 'ceb']) {
    const v = dict(lang).app.verify;
    assert.match(v.resendIn(42), /42/, lang);
    for (const key of ['body2', 'spamHint', 'continueCta', 'wrongEmail', 'errTooMany', 'errNotYet']) assert.doesNotMatch(v[key], /—/, `${lang}.${key}`);
  }
});
test('the website only reads the app subscription, and sells nothing', () => {
  const sub = read('src/lib/subscription.ts');
  assert.match(sub, /getDoc\(doc\(db, 'subscriptions', userId\)\)/);
  assert.doesNotMatch(sub, /setDoc|updateDoc|addDoc|deleteDoc|httpsCallable/);
  for (const lang of ['en', 'tl', 'ceb']) assert.equal(typeof dict(lang).app.profile.membershipNote, 'string', lang);
});

// ---- Legal identity: one file, marked placeholders, nothing invented ----
test('Terms and Privacy show each legal detail from the one config file, or a marked placeholder', () => {
  const details = JSON.parse(read('src/config/legal.json'));
  const terms = read('dist/terms/index.html');
  const privacy = read('dist/privacy/index.html');
  for (const [field, pages] of Object.entries({ companyName: [terms, privacy], registeredAddress: [terms, privacy], governingLaw: [terms] })) {
    const value = String(details[field] ?? '').trim();
    for (const page of pages) {
      if (value) {
        assert.ok(page.includes(`data-legal-detail="${field}"`), field);
        assert.ok(!page.includes(`data-legal-placeholder="${field}"`), field);
      } else {
        assert.ok(page.includes(`data-legal-placeholder="${field}"`), `${field} placeholder`);
      }
    }
  }
  assert.match(read('astro.config.mjs'), /LEGAL DETAILS MISSING/);
});
test('pages load no fonts from Google', () => {
  assert.doesNotMatch(read('src/styles/globals.css'), /fonts\.googleapis|fonts\.gstatic/);
  assert.doesNotMatch(read('dist/index.html') + read('dist/app/index.html'), /fonts\.googleapis|fonts\.gstatic/);
});

// ---- Shared contract with the mobile app (joint round, 14 December 2026) ----
const code = file => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('likes are stored under the fixed {from}_{to} id and the website never creates a match', () => {
  const src = code('src/lib/matching.ts');
  assert.match(src, /setDoc\(doc\(db, 'swipes', swipeId\(fromUserId, toUserId\)\)/);
  assert.doesNotMatch(src, /addDoc/);
  assert.doesNotMatch(src, /setDoc\(doc\(db, 'matches'/);
  assert.equal(load('src/lib/matching.ts').swipeId('a', 'b'), 'a_b');
});

test('the website never writes subscription or credit records', () => {
  const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(`${dir}/${e.name}`) : /\.(ts|tsx|astro)$/.test(e.name) ? [`${dir}/${e.name}`] : []);
  for (const file of walk('src')) {
    const src = code(file);
    for (const name of ['subscriptions', 'credits']) {
      if (!src.includes(`'${name}'`)) continue;
      assert.doesNotMatch(src, new RegExp(`(setDoc|updateDoc|addDoc|deleteDoc|batch\\.(set|update))\\([^;]*'${name}'`), `${file} writes ${name}`);
    }
  }
});

test('a call is only joined with a token from the server', () => {
  const agora = code('src/lib/agora.ts');
  assert.match(agora, /client\.join\(opts\.token\.appId, opts\.token\.channelName, opts\.token\.token, opts\.token\.uid\)/);
  assert.doesNotMatch(agora, /client\.join\([^)]*null/);
  assert.equal((agora.match(/client\.join\(/g) || []).length, 1);
  const overlay = code('src/components/app/CallOverlay.tsx');
  assert.ok(overlay.indexOf('fetchCallToken(callId)') > -1 && overlay.indexOf('fetchCallToken(callId)') < overlay.indexOf('joinCall({'));
  assert.match(read('src/lib/calls.ts'), /Video calling is not switched on yet/);
  assert.match(code('src/lib/calls.ts'), /httpsCallable<[^>]*>\(functions, 'getCallToken'\)/);
});

test('other members only ever see a first name', () => {
  const { publicName } = load('src/lib/profiles.ts');
  assert.equal(publicName({ firstName: 'Maria', name: 'Maria Santos' }), 'Maria');
  assert.equal(publicName({ name: 'Ana' }), 'Ana');
  assert.equal(publicName({}, 'Member'), 'Member');
  const profiles = code('src/lib/profiles.ts');
  assert.match(profiles, /delete payload\.lastName/);
  assert.doesNotMatch(code('src/components/auth/SignupWizard.tsx'), /lastName|surname/i);
  const fn = code('functions/src/index.ts');
  assert.match(fn, /name: publicName\(p\)/);
  assert.doesNotMatch(fn, /lastName/);
});

test('reports use the shape the app and the moderation queue expect', () => {
  const src = code('src/lib/reports.ts');
  for (const field of ['reporterId', 'targetId', 'reportedUserId', 'reason', 'category', 'details', "status: 'open'", "source: 'web'", 'createdAt', 'timestamp']) {
    assert.ok(src.includes(field), field);
  }
});

test('the two rules files are the shared ones and the email and paywall switches default to off', () => {
  const rules = read('firestore.rules');
  assert.match(rules, /data\.get\('emailVerifiedEnforced', false\) == true/);
  assert.match(rules, /data\.get\('paywallEnforced', false\) == true/);
  assert.match(rules, /match \/subscriptions\/\{userId\} \{\s+allow read: if isOwner\(userId\);\s+allow write: if false;/);
});

test('functions limit how often a member can call them, and App Check is wired but not enforced', () => {
  const fn = code('functions/src/index.ts');
  assert.equal((fn.match(/await limitCalls\(uid, '/g) || []).length, 7);
  assert.match(fn, /process\.env\.APP_CHECK_ENFORCED === 'true'/);
  assert.doesNotMatch(fn, /enforceAppCheck:\s*true/);
  assert.match(code('src/lib/firebase.ts'), /if \(!APPCHECK_SITE_KEY/);
});

// The app's functions live in the `app` codebase of the same Firebase project.
// A name used there must never be exported here, or one deploy would fight the other.
const APP_FUNCTIONS = ['deleteAccount', 'getCallToken', 'onNewCall', 'onNewComment', 'onNewFollow', 'onNewMatch', 'onNewMessage', 'onNewReport', 'onNewSwipe', 'onPostGift', 'onProfileGift', 'onStreamGift', 'onSwipeChanged', 'onVerificationApproved', 'revenueCatWebhook'];
const WEBSITE_FUNCTIONS = ['activateBoost', 'createCoinCheckout', 'onUserBanned', 'purgeDeletedUser', 'requestPayout', 'scanComment', 'scanMessage', 'scanPost', 'sendPaidGift', 'sendProfileGift', 'sendStreamGift', 'stripeWebhook', 'syncPostIndex', 'syncProfileIndex', 'translateText'];

test('the website codebase exports exactly its own functions and none of the app\'s', () => {
  const names = [...read('functions/src/index.ts').matchAll(/^export const (\w+)\b/gm)].map(m => m[1]).sort();
  assert.deepEqual(names, WEBSITE_FUNCTIONS);
  for (const name of names) assert.ok(!APP_FUNCTIONS.includes(name), name);
  assert.equal(JSON.parse(read('firebase.json')).functions[0].codebase, 'default');
  assert.match(JSON.parse(read('functions/package.json')).scripts.deploy, /--only functions:default$/);
});

test('the website functions never create matches, subscriptions or push notifications (the app codebase does)', () => {
  const fn = code('functions/src/index.ts');
  assert.doesNotMatch(fn, /collection\('matches'\)\.(add|doc\([^)]*\)\.(set|create))/);
  assert.doesNotMatch(fn, /collection\('subscriptions'\)\.doc\([^)]*\)\.(set|update|create)/);
  assert.doesNotMatch(fn, /messaging\(\)|expo-server-sdk/);
});

// The rules are one shared set. The same two checksums are pinned in the app
// repo (tests/rules-mirror.test.cjs), so changing one copy alone fails a test.
test('firestore.rules and storage.rules are the shared set, byte for byte', () => {
  const sha = file => require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex');
  assert.equal(sha('firestore.rules'), 'ee68534a6ab7d8fceb35e38df975da9698d77578fe588885d62d3e3187f099ab');
  assert.equal(sha('storage.rules'), '2dd1e65137a6d18da4ac91b8565102232a74ea2992bd2e50c378f8af8ecb2886');
});
