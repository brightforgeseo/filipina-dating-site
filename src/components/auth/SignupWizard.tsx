import React from 'react';
import { Icon, BrandMark } from '../icons';
import { signUpEmail, signInGoogle, sendVerification, watchAuth } from '../../lib/auth';
import { saveProfile, getProfile, parseAdultAge, needsOnboarding, MIN_AGE, MAX_AGE, type Profile } from '../../lib/profiles';
import { uploadProfileImage } from '../../lib/storage';
import { INTEREST_OPTIONS, COUNTRY_OPTIONS, LOOKING_FOR_OPTIONS } from '../../lib/constants';
import { t, localizePath, type Lang, type Dict } from '../../i18n';

type Gender = 'female' | 'male' | 'other';

export default function SignupWizard({ lang = 'en' }: { lang?: Lang }) {
  const d = t(lang);
  const S = d.auth.signup;
  const [step, setStep] = React.useState(1);
  const [err, setErr] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // Step 1
  const [firstName, setFirstName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [age, setAge] = React.useState('');
  const [gender, setGender] = React.useState<Gender>('female');
  const [agreed, setAgreed] = React.useState(false);
  // True when step 2 must also collect name, age and gender: Google sign-in
  // skips step 1, and members sent back from the app have gaps to fill.
  const [askIdentity, setAskIdentity] = React.useState(false);

  // Step 2 (profile)
  const [city, setCity] = React.useState('');
  const [country, setCountry] = React.useState('Philippines');
  const [bio, setBio] = React.useState('');
  const [lookingFor, setLookingFor] = React.useState('Serious relationship');

  const [interests, setInterests] = React.useState<string[]>([]);
  const toggle = (t: string) =>
    setInterests((s) => (s.includes(t) ? s.filter((x) => x !== t) : [...s, t]));
  const [photo, setPhoto] = React.useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = React.useState<string | null>(null);
  const pickPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] || null;
    setPhoto(f);
    setPhotoPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return f ? URL.createObjectURL(f) : null;
    });
  };

  // Carry what we already know about a member into the form.
  const prefill = (p: Profile | null, fallbackName = '') => {
    setFirstName((p?.name && p.name !== 'New member' ? p.name : '') || fallbackName);
    if (parseAdultAge(p?.age) !== null) setAge(String(p!.age));
    if (p?.gender) setGender(p.gender);
    if (p?.city) setCity(p.city);
    if (p?.country && COUNTRY_OPTIONS.includes(p.country)) setCountry(p.country);
    if (p?.bio) setBio(p.bio);
    if (p?.lookingFor && LOOKING_FOR_OPTIONS.includes(p.lookingFor)) setLookingFor(p.lookingFor);
    if (p?.interests?.length) setInterests(p.interests);
  };

  // /signup?complete=1: a signed-in member whose profile has no name or no
  // adult age (see useProfileGate) finishes it here.
  React.useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('complete')) return;
    let unsub = () => {};
    try {
      unsub = watchAuth(async (user) => {
        unsub();
        if (!user) return;
        const existing = await getProfile(user.uid).catch(() => null);
        if (existing && !needsOnboarding(existing)) { window.location.href = '/app/'; return; }
        prefill(existing, user.displayName?.split(' ')[0] || '');
        setAskIdentity(true);
        setStep(2);
      });
    } catch {}
    return () => unsub();
  }, []);

  const submit1 = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    // Checked before any account exists: nobody under 18 gets a login.
    const adultAge = parseAdultAge(age);
    if (adultAge === null) { setErr(S.ageError); return; }
    if (!agreed) { setErr(S.agreeError); return; }
    setBusy(true);
    try {
      const user = await signUpEmail(email.trim(), password);
      // Fire-and-forget: the /app pages gate on emailVerified and offer resend.
      sendVerification(user)
        .then(() => { try { sessionStorage.setItem('filwest.verifySentAt', String(Date.now())); } catch {} })
        .catch(() => {});
      await saveProfile(user.uid, {
        name: firstName.trim(),
        age: adultAge,
        gender,
        verified: false,
      });
      setStep(2);
    } catch (e: any) {
      setErr(humanizeAuthError(e, d));
    } finally {
      setBusy(false);
    }
  };

  const submit2 = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const adultAge = parseAdultAge(age);
    if (adultAge === null) { setErr(S.ageError); return; }
    if (!firstName.trim()) { setErr(d.auth.errors.profileSave); return; }
    if (askIdentity && !agreed) { setErr(S.agreeError); return; }
    setBusy(true);
    try {
      const { currentUser } = await import('../../lib/auth');
      const u = currentUser();
      if (!u) throw new Error('not-signed-in');
      // Photo upload is best-effort — never lose the signup over it.
      let images: string[] | undefined;
      if (photo) {
        try {
          images = [await uploadProfileImage(u.uid, photo)];
        } catch {}
      }
      await saveProfile(u.uid, {
        name: firstName.trim(),
        age: adultAge,
        gender,
        city: city.trim(),
        country,
        bio: bio.trim(),
        lookingFor,
        interests,
        ...(images ? { images } : {}),
        // Fields the mobile app expects on every profile: a single location
        // string, the matching target gender, and the completion flag it
        // gates login/discovery on.
        location: [city.trim(), country].filter(Boolean).join(', '),
        ...(gender === 'male' || gender === 'female'
          ? { targetGender: gender === 'male' ? 'female' : 'male' }
          : {}),
        profileCompleted: true,
      });
      window.location.href = '/app/';
    } catch {
      setErr(d.auth.errors.profileSave);
    } finally {
      setBusy(false);
    }
  };

  const googleSignup = async () => {
    setErr(null);
    if (!agreed) { setErr(S.agreeError); return; }
    setBusy(true);
    try {
      const user = await signInGoogle();
      // Returning members (e.g. mobile signups) already have a profile —
      // rewriting `verified` on an existing doc is rejected by the rules.
      const existing = await getProfile(user.uid);
      if (existing && !needsOnboarding(existing) && existing.profileCompleted) {
        window.location.href = '/app/';
        return;
      }
      const googleName = user.displayName?.split(' ')[0] || '';
      if (!existing) {
        await saveProfile(user.uid, {
          name: googleName || 'New member',
          verified: false,
        });
      }
      // Google gives us no age or gender, so step 2 asks for them.
      prefill(existing, googleName);
      setAskIdentity(true);
      setStep(2);
    } catch (e: any) {
      setErr(humanizeAuthError(e, d));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid md:grid-cols-2 min-h-[calc(100vh-68px)]">
      <div className="p-10 md:p-14 flex flex-col justify-center max-w-[520px] md:ml-auto w-full">
        <div className="eyebrow">{S.stepOf(step)}</div>
        <h1 className="heading-1 text-5xl mt-3">
          {step === 1 ? S.title1 : S.title2}
        </h1>
        <p className="text-[15px] text-ink-soft mt-2.5 mb-8">
          {step === 1 ? S.sub1 : S.sub2}
        </p>

        {step === 1 && (
          <form onSubmit={submit1} className="flex flex-col gap-3.5">
            <div className="field">
              <label htmlFor="su-name">{S.firstName}</label>
              <input id="su-name" required autoComplete="given-name" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="su-email">{S.email}</label>
              <input id="su-email" required type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="su-password">{S.password}</label>
              <input id="su-password" required type="password" minLength={6} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="field">
                <label htmlFor="su-age">{S.age}</label>
                <input id="su-age" required type="number" inputMode="numeric" min={MIN_AGE} max={MAX_AGE} value={age} onChange={(e) => setAge(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="su-gender">{S.iAmA}</label>
                <select id="su-gender" value={gender} onChange={(e) => setGender(e.target.value as Gender)}>
                  <option value="female">{S.woman}</option>
                  <option value="male">{S.man}</option>
                  <option value="other">{S.other}</option>
                </select>
              </div>
            </div>
            <label className="flex items-start gap-2.5 text-[13px] leading-snug text-ink-soft cursor-pointer">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#FF1493]" />
              <span>
                {S.agreeA}
                <a href="/terms/" target="_blank" rel="noopener" className="text-coral font-semibold underline underline-offset-2">{S.agreeTerms}</a>
                {S.agreeB}
                <a href="/privacy/" target="_blank" rel="noopener" className="text-coral font-semibold underline underline-offset-2">{S.agreePrivacy}</a>
                {S.agreeC}
              </span>
            </label>
            {err && <div role="alert" className="text-sm px-3 py-2 rounded-lg" style={{ background: 'rgba(255,20,147,0.08)', color: 'var(--coral)' }}>{err}</div>}
            <button type="submit" disabled={busy} className="btn btn-primary btn-lg justify-center disabled:opacity-60">
              {busy ? S.busy1 : S.cta1} <Icon.Arrow />
            </button>
            <div className="flex items-center gap-3.5 my-1 text-muted text-xs before:flex-1 before:h-px before:bg-line after:flex-1 after:h-px after:bg-line"><span>{S.or}</span></div>
            <button type="button" onClick={googleSignup} disabled={busy} className="flex items-center justify-center gap-2.5 p-3 border border-line rounded-xl bg-white text-sm font-medium hover:bg-ivory disabled:opacity-60">
              {S.google}
            </button>
          </form>
        )}

        {step === 2 && (
          <form onSubmit={submit2} className="flex flex-col gap-3.5">
            {askIdentity && (
              <>
                <div className="field">
                  <label htmlFor="su2-name">{S.firstName}</label>
                  <input id="su2-name" required value={firstName} onChange={(e) => setFirstName(e.target.value)} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="field">
                    <label htmlFor="su2-age">{S.age}</label>
                    <input id="su2-age" required type="number" inputMode="numeric" min={MIN_AGE} max={MAX_AGE} value={age} onChange={(e) => setAge(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="su2-gender">{S.iAmA}</label>
                    <select id="su2-gender" value={gender} onChange={(e) => setGender(e.target.value as Gender)}>
                      <option value="female">{S.woman}</option>
                      <option value="male">{S.man}</option>
                      <option value="other">{S.other}</option>
                    </select>
                  </div>
                </div>
              </>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="field">
                <label htmlFor="su-city">{S.city}</label>
                <input id="su-city" value={city} onChange={(e) => setCity(e.target.value)} placeholder={S.cityPh} />
              </div>
              <div className="field">
                <label htmlFor="su-country">{S.country}</label>
                <select id="su-country" value={country} onChange={(e) => setCountry(e.target.value)}>
                  {COUNTRY_OPTIONS.map((c) => <option key={c} value={c}>{d.options.countries[c] || c}</option>)}
                </select>
              </div>
            </div>
            <div className="field">
              <label htmlFor="su-looking">{S.lookingFor}</label>
              <select id="su-looking" value={lookingFor} onChange={(e) => setLookingFor(e.target.value)}>
                {LOOKING_FOR_OPTIONS.map((o) => <option key={o} value={o}>{d.options.lookingFor[o] || o}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="su-bio">{S.bioLabel}</label>
              <textarea id="su-bio" rows={3} maxLength={500} value={bio} onChange={(e) => setBio(e.target.value)} placeholder={S.bioPh} />
            </div>
            <div className="field">
              <label htmlFor="su-photo">{S.photoLabel}</label>
              <div className="flex items-center gap-3 mt-1">
                {photoPreview && (
                  <img src={photoPreview} alt="" className="w-14 h-14 rounded-full object-cover border border-line" />
                )}
                <input id="su-photo" type="file" accept="image/*" onChange={pickPhoto} className="text-sm" />
              </div>
            </div>
            <div className="field">
              <label id="su-interests">{S.interests}</label>
              <div className="flex flex-wrap gap-1.5 mt-1" role="group" aria-labelledby="su-interests">
                {INTEREST_OPTIONS.map((t) => (
                  <button
                    type="button"
                    key={t}
                    onClick={() => toggle(t)}
                    aria-pressed={interests.includes(t)}
                    className="chip cursor-pointer"
                    style={interests.includes(t) ? { background: 'var(--coral)', color: '#fff', borderColor: 'var(--coral)' } : {}}
                  >
                    {d.options.interests[t] || t}
                  </button>
                ))}
              </div>
            </div>
            {askIdentity && (
              <label className="flex items-start gap-2.5 text-[13px] leading-snug text-ink-soft cursor-pointer">
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#FF1493]" />
                <span>
                  {S.agreeA}
                  <a href="/terms/" target="_blank" rel="noopener" className="text-coral font-semibold underline underline-offset-2">{S.agreeTerms}</a>
                  {S.agreeB}
                  <a href="/privacy/" target="_blank" rel="noopener" className="text-coral font-semibold underline underline-offset-2">{S.agreePrivacy}</a>
                  {S.agreeC}
                </span>
              </label>
            )}
            {err && <div role="alert" className="text-sm px-3 py-2 rounded-lg" style={{ background: 'rgba(255,20,147,0.08)', color: 'var(--coral)' }}>{err}</div>}
            <div className="flex gap-2.5">
              {!askIdentity && <button type="button" className="btn btn-ghost" onClick={() => setStep(1)}>{S.back}</button>}
              <button type="submit" disabled={busy} className="btn btn-primary flex-1 justify-center disabled:opacity-60">
                {busy ? S.busy2 : S.cta2} <Icon.Arrow />
              </button>
            </div>
          </form>
        )}

        <div className="mt-6 text-sm text-ink-soft">
          {S.already} <a href={localizePath('/login', lang)} className="text-coral font-semibold underline underline-offset-[3px]">{S.login}</a>
        </div>
      </div>

      <div className="hidden md:flex p-14 flex-col justify-between relative" style={{ background: 'linear-gradient(135deg, #2A1F24 0%, #4A2332 100%)', color: '#FFF5F7' }}>
        <div>
          <div className="flex items-center gap-2.5 text-[22px] font-display font-bold">
            <BrandMark size={32} />
            FilWest
          </div>
          <div className="mt-12 font-display font-bold text-[30px] leading-[1.1]">
            {S.panelTitle1}<br /><span style={{ color: 'var(--coral-2)' }}>{S.panelTitle2}</span>
          </div>
          <div className="mt-9 flex flex-col gap-3">
            {[
              { n: '1', t: S.panelStep1 },
              { n: '2', t: S.panelStep2 },
            ].map((s, i) => {
              const idx = i + 1;
              const active = idx === step, done = idx < step;
              return (
                <div key={s.n} className="flex gap-4 items-center px-4 py-3 rounded-xl" style={{ background: active ? 'rgba(255,107,157,0.12)' : 'transparent', border: active ? '1px solid rgba(255,107,157,0.3)' : '1px solid rgba(255,255,255,0.08)' }}>
                  <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold" style={{ background: done ? 'var(--ok)' : active ? 'var(--coral)' : 'rgba(255,255,255,0.08)', color: done || active ? '#fff' : 'rgba(255,245,247,0.6)' }}>
                    {done ? <Icon.Check size={14} /> : s.n}
                  </div>
                  <div className="text-sm" style={{ color: active ? '#FFF5F7' : 'rgba(255,245,247,0.7)', fontWeight: active ? 600 : 400 }}>{s.t}</div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="text-xs flex items-center gap-1.5" style={{ color: 'rgba(255,245,247,0.55)' }}>
          <Icon.Lock size={12} /> {S.panelNote}
        </div>
      </div>
    </div>
  );
}

function humanizeAuthError(e: any, d: Dict): string {
  const E = d.auth.errors;
  if (e?.message === 'firebase-not-configured') return E.notConfigured;
  const code: string | undefined = e?.code;
  if (!code) return E.generic;
  if (code.includes('email-already-in-use')) return E.emailInUse;
  if (code.includes('weak-password')) return E.weakPassword;
  if (code.includes('invalid-email')) return E.invalidEmail;
  if (code.includes('network')) return E.network;
  return E.signupFailed;
}
