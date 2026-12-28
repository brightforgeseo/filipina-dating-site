import React from 'react';
import type { User } from 'firebase/auth';
import { Icon } from '../icons';
import { sendVerification, signOutUser } from '../../lib/auth';
import { useLang } from '../../i18n/react';

// Firebase throttles verification emails per address. Waiting a minute
// between sends keeps members clear of that limit and of their spam filter.
export const RESEND_COOLDOWN_SECONDS = 60;
const SENT_AT_KEY = 'filwest.verifySentAt';

function secondsLeft(): number {
  try {
    const sentAt = Number(sessionStorage.getItem(SENT_AT_KEY) || 0);
    return Math.max(0, Math.ceil(RESEND_COOLDOWN_SECONDS - (Date.now() - sentAt) / 1000));
  } catch {
    return 0;
  }
}

// Shown instead of every app screen until a password account has confirmed
// its email address. Nothing behind it loads while it is on screen.
export default function VerifyEmail({ user }: { user: User }) {
  const { d } = useLang();
  const V = d.app.verify;
  const [sent, setSent] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [wait, setWait] = React.useState(0);

  // Sign-up sends the first email moments before this screen appears, so the
  // countdown starts from then if this browser tab did the signing up.
  React.useEffect(() => {
    setWait(secondsLeft());
    const tick = setInterval(() => setWait(secondsLeft()), 1000);
    return () => clearInterval(tick);
  }, []);

  const isVerified = React.useCallback(async (): Promise<boolean> => {
    await user.reload();
    if (!user.emailVerified) return false;
    // Refresh the session token so it carries the verified flag straight away.
    await user.getIdToken(true).catch(() => {});
    return true;
  }, [user]);

  // Most people click the link in another tab or on their phone. Notice it
  // without making them press anything: when they come back, and on a timer.
  React.useEffect(() => {
    let stopped = false;
    const quietCheck = async () => {
      if (stopped || document.visibilityState !== 'visible') return;
      try {
        if (await isVerified()) window.location.reload();
      } catch {}
    };
    const timer = setInterval(quietCheck, 5000);
    window.addEventListener('focus', quietCheck);
    document.addEventListener('visibilitychange', quietCheck);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('focus', quietCheck);
      document.removeEventListener('visibilitychange', quietCheck);
    };
  }, [isVerified]);

  const resend = async () => {
    if (busy || secondsLeft() > 0) return;
    setErr(null);
    setSent(false);
    setBusy(true);
    try {
      await sendVerification(user);
      try { sessionStorage.setItem(SENT_AT_KEY, String(Date.now())); } catch {}
      setWait(secondsLeft());
      setSent(true);
    } catch (e: any) {
      setErr(e?.code?.includes('too-many-requests') ? V.errTooMany : V.errSend);
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    setErr(null);
    setChecking(true);
    try {
      if (await isVerified()) {
        window.location.reload();
        return;
      }
      setErr(V.errNotYet);
    } catch {
      setErr(V.errCheck);
    } finally {
      setChecking(false);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-ivory p-6">
      <div className="bg-white border border-line rounded-2xl p-10 max-w-[440px] w-full text-center max-sm:p-7">
        <div className="w-14 h-14 rounded-full mx-auto flex items-center justify-center text-white mb-5" style={{ background: 'var(--coral)' }}>
          <Icon.Mail size={26} />
        </div>
        <h1 className="font-display font-bold text-[26px] m-0 mb-2">{V.title}</h1>
        <p className="text-[15px] text-ink-soft leading-[1.55]">
          {V.body1} <strong className="break-all">{user.email}</strong>. {V.body2}
        </p>
        <p className="text-[13px] text-muted leading-[1.5] mt-3">{V.spamHint}</p>
        <div aria-live="polite">
          {sent && (
            <div className="text-sm px-3 py-2 rounded-lg mt-4" style={{ background: 'rgba(76,175,80,0.1)', color: 'var(--ok)' }}>
              {V.sent}
            </div>
          )}
          {err && (
            <div role="alert" className="text-sm px-3 py-2 rounded-lg mt-4" style={{ background: 'rgba(255,20,147,0.08)', color: 'var(--coral)' }}>
              {err}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-2.5 mt-6">
          <button onClick={check} disabled={checking} className="btn btn-primary justify-center disabled:opacity-60">
            {checking ? V.checking : V.continueCta}
          </button>
          <button onClick={resend} disabled={busy || wait > 0} className="btn btn-ghost justify-center disabled:opacity-60">
            {busy ? V.sending : wait > 0 ? V.resendIn(wait) : V.resend}
          </button>
        </div>
        <button
          onClick={async () => { await signOutUser(); window.location.href = '/'; }}
          className="text-xs text-muted hover:text-coral mt-5"
        >
          {V.wrongEmail}
        </button>
      </div>
    </main>
  );
}
