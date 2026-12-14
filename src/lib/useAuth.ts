import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { watchAuth, needsEmailVerification } from './auth';
import { getProfile, needsOnboarding } from './profiles';

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsub = watchAuth((u) => {
      setUser(u);
      setLoading(false);
    });
    return unsub;
  }, []);

  // Register for web push once a member is signed in. Lazy-imported so the
  // messaging SDK only loads in the browser for authenticated sessions.
  useEffect(() => {
    if (!user) return;
    import('./push')
      .then(({ registerWebPush }) => registerWebPush(user))
      .catch(() => {});
  }, [user]);

  return { user, loading };
}

// Sends a signed-in member without a finished profile (no name, or no adult
// age) to the last sign-up step. Read failures leave the page alone: the
// security rules still apply, and a network blip must not bounce members.
export function useProfileGate(user: User | null, loading: boolean) {
  useEffect(() => {
    if (loading || !user || needsEmailVerification(user)) return;
    let cancelled = false;
    getProfile(user.uid)
      .then((p) => {
        if (!cancelled && needsOnboarding(p)) window.location.href = '/signup/?complete=1';
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [user, loading]);
}
