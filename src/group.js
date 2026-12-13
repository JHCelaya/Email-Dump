// Groups classified messages by sender and ranks them.
// One pass over all messages, then a sort over senders only.

import { classify, BUCKETS } from './classify.js';

export function groupBySender(messages) {
  const senders = new Map();

  for (const msg of messages) {
    const key = msg.fromEmail || '(unknown sender)';
    let s = senders.get(key);
    if (!s) {
      s = {
        email: key,
        name: msg.fromName,
        count: 0,
        unread: 0,
        bytes: 0,
        protectedCount: 0,
        bucketVotes: {},
        ids: [],
      };
      senders.set(key, s);
    }

    const bucket = classify(msg);
    s.count++;
    s.bytes += msg.sizeEstimate;
    s.ids.push(msg.id);
    if (msg.labels.includes('UNREAD')) s.unread++;
    if (bucket === 'Protected') s.protectedCount++;
    s.bucketVotes[bucket] = (s.bucketVotes[bucket] ?? 0) + 1;
    if (!s.name && msg.fromName) s.name = msg.fromName;
  }

  // A sender's bucket is whichever bucket most of their emails fell into.
  // Protected emails are counted separately and never decide the bucket,
  // unless every email from that sender is protected.
  const groups = [...senders.values()].map((s) => {
    const votes = Object.entries(s.bucketVotes).filter(([b]) => b !== 'Protected');
    votes.sort((a, b) => b[1] - a[1] || BUCKETS.indexOf(a[0]) - BUCKETS.indexOf(b[0]));
    const { bucketVotes, ...rest } = s;
    return { ...rest, bucket: votes.length ? votes[0][0] : 'Protected' };
  });

  return rankSenders(groups, 'count');
}

// sortBy: 'count' | 'bytes' | 'unread'
export function rankSenders(groups, sortBy = 'count') {
  return [...groups].sort((a, b) => b[sortBy] - a[sortBy] || a.email.localeCompare(b.email));
}

// Totals per bucket, in BUCKETS order, skipping empty buckets.
export function summarizeBuckets(groups) {
  const totals = new Map(BUCKETS.map((b) => [b, { bucket: b, senders: 0, count: 0, bytes: 0 }]));
  for (const g of groups) {
    const t = totals.get(g.bucket);
    t.senders++;
    t.count += g.count;
    t.bytes += g.bytes;
  }
  return [...totals.values()].filter((t) => t.count > 0);
}
