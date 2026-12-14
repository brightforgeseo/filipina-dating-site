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
