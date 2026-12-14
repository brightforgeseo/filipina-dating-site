/**
 * Thin wrapper over the Agora Web SDK for 1-on-1 calls. Lazy-loads the SDK so
 * it never touches the SSR/initial bundle. A call is only ever joined with a
 * token from the server (getCallToken), using the seat number that token was
 * issued for, exactly like the mobile app. There is no tokenless join.
 */
import type { CallToken } from './calls';

let AgoraRTCMod: any = null;

async function getAgora(): Promise<any> {
  if (!AgoraRTCMod) {
    AgoraRTCMod = (await import('agora-rtc-sdk-ng')).default;
  }
  return AgoraRTCMod;
}

export type AgoraSession = {
  leave: () => Promise<void>;
  setMic: (on: boolean) => void;
  setCam: (on: boolean) => void;
};

export async function joinCall(opts: {
  /** From fetchCallToken. Required: we never join without one. */
  token: CallToken;
  /** Called when Agora says the token is about to run out. */
  renewToken?: () => Promise<CallToken>;
  localEl: HTMLElement;
  remoteEl: HTMLElement;
  onRemoteJoined?: () => void;
  onRemoteLeft?: () => void;
}): Promise<AgoraSession> {
  const AgoraRTC = await getAgora();
  const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });

  client.on('user-published', async (user: any, mediaType: 'audio' | 'video') => {
    await client.subscribe(user, mediaType);
    if (mediaType === 'video') {
      user.videoTrack?.play(opts.remoteEl);
    }
    if (mediaType === 'audio') {
      user.audioTrack?.play();
    }
    // Flip "connected" as soon as the remote publishes anything, so an
    // audio-first (or camera-off) peer doesn't leave us stuck on "Connecting…".
    opts.onRemoteJoined?.();
  });
  client.on('user-left', () => opts.onRemoteLeft?.());

  if (!opts.token?.token || !opts.token.appId || !opts.token.channelName) {
    throw new Error('call-token-required');
  }
  client.on('token-privilege-will-expire', async () => {
    try {
      const next = await opts.renewToken?.();
      if (next?.token) await client.renewToken(next.token);
    } catch {
      /* the call ends when the token runs out */
    }
  });
  client.on('token-privilege-did-expire', () => opts.onRemoteLeft?.());

  await client.join(opts.token.appId, opts.token.channelName, opts.token.token, opts.token.uid);

  const [micTrack, camTrack] = await AgoraRTC.createMicrophoneAndCameraTracks();
  camTrack.play(opts.localEl);
  await client.publish([micTrack, camTrack]);

  return {
    leave: async () => {
      try {
        micTrack.close();
        camTrack.close();
        await client.leave();
      } catch {
        /* already gone */
      }
    },
    setMic: (on: boolean) => micTrack.setEnabled(on).catch(() => {}),
    setCam: (on: boolean) => camTrack.setEnabled(on).catch(() => {}),
  };
}
