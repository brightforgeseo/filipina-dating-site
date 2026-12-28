import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { firebase } from './firebase';

// Canonical reason values stored in Firestore; labels are translated in the UI.
export const REPORT_REASONS = ['fake', 'money', 'abusive', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

// The finer-grained category the app stores next to `reason`.
const CATEGORY: Record<ReportReason, string> = {
  fake: 'fake_profile',
  money: 'scam',
  abusive: 'harassment',
  other: 'other',
};

export const MAX_REPORT_DETAILS = 1000;

// Same document shape as the app (utils/moderation.ts in the app repo), so the
// moderation queue reads reports from both in one way.
export async function submitReport(input: {
  reporterId: string;
  targetId: string;
  reason: ReportReason;
  details?: string;
  matchId?: string;
  messageId?: string;
  messageText?: string;
}) {
  const { db } = firebase();
  const payload: Record<string, any> = {
    reporterId: input.reporterId,
    targetId: input.targetId,
    reportedUserId: input.targetId,
    reason: input.reason,
    category: CATEGORY[input.reason] ?? 'other',
    details: (input.details || '').trim().slice(0, MAX_REPORT_DETAILS),
    status: 'open',
    source: 'web',
    createdAt: serverTimestamp(),
    timestamp: serverTimestamp(),
  };
  if (input.matchId) payload.matchId = input.matchId;
  if (input.messageId) payload.messageId = input.messageId;
  if (input.messageText) payload.messageText = input.messageText.slice(0, 500);
  await addDoc(collection(db, 'reports'), payload);
}
