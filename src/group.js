// Groups classified messages by sender and ranks them.
// One pass over all messages, then a sort over senders only.

import { classifyContent, isProtected, BUCKETS } from './classify.js';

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
        unsubscribe: null,
        unsubscribeTime: -Infinity,
      };
      senders.set(key, s);
    }

    const bucket = classifyContent(msg);
    s.count++;
    s.bytes += msg.sizeEstimate;
    s.ids.push(msg.id);
    if (msg.labels.includes('UNREAD')) s.unread++;
    if (isProtected(msg)) s.protectedCount++;
    s.bucketVotes[bucket] = (s.bucketVotes[bucket] ?? 0) + 1;
    if (!s.name && msg.fromName) s.name = msg.fromName;
    // Use the newest email's unsubscribe link: old links can expire.
    if (msg.unsubscribe) {
      const t = Date.parse(msg.date) || 0;
      if (t >= s.unsubscribeTime) {
        s.unsubscribe = msg.unsubscribe;
        s.unsubscribeTime = t;
      }
    }
  }

  // A sender's bucket is whichever kind most of their emails are. Starred
  // emails are kept no matter what; the sender only lands in Protected when
  // every one of their emails is starred.
  const groups = [...senders.values()].map((s) => {
    const votes = Object.entries(s.bucketVotes);
    votes.sort((a, b) => b[1] - a[1] || BUCKETS.indexOf(a[0]) - BUCKETS.indexOf(b[0]));
    const { bucketVotes, unsubscribeTime, ...rest } = s;
    const contentBucket = votes[0][0];
    return { ...rest, contentBucket, bucket: s.protectedCount === s.count ? 'Protected' : contentBucket };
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

// ---------- smart scan ----------

// Pick `n` IDs spread evenly across the whole list (which runs newest to
// oldest), so old bulk senders show up in the sample too, not only recent ones.
export function spreadSample(ids, n) {
  if (n >= ids.length) return [...ids];
  if (n <= 0) return [];
  const step = ids.length / n;
  return Array.from({ length: n }, (_, i) => ids[Math.floor(i * step)]);
}

// Merge a header sample with exact per-sender searches.
//   sampleMessages: parsed messages from the sample (decide bucket, name, size)
//   senderIds:      Map of sender email -> every email ID from that sender
//                   (senders not searched yet fall back to their sample IDs)
//   unreadIds, starredIds: Sets of IDs from "is:unread" / "is:starred" searches
// Sizes are estimated: the sender's average sampled size times their count.
export function buildSenderGroups({ sampleMessages, senderIds = new Map(), unreadIds = new Set(), starredIds = new Set() }) {
  const sampled = groupBySender(sampleMessages);

  const groups = sampled.map((g) => {
    const exact = senderIds.has(g.email);
    const ids = exact ? senderIds.get(g.email) : g.ids;
    let unread = 0;
    let protectedCount = 0;
    const deletableIds = [];
    for (const id of ids) {
      if (unreadIds.has(id)) unread++;
      if (starredIds.has(id)) protectedCount++;
      else deletableIds.push(id);
    }
    const avgBytes = g.count ? g.bytes / g.count : 0;
    return {
      email: g.email,
      name: g.name,
      bucket: protectedCount === ids.length ? 'Protected' : g.contentBucket,
      contentBucket: g.contentBucket,
      unsubscribe: g.unsubscribe ?? null,
      count: ids.length,
      unread,
      protectedCount,
      bytes: Math.round(avgBytes * ids.length),
      bytesEstimated: true,
      exact,
      ids,
      deletableIds,
    };
  });

  return rankSenders(groups, 'count');
}

// How much of the mailbox the listed senders cover. IDs are de-duplicated
// in case two searches overlap.
export function coverage(groups, totalEmails) {
  const seen = new Set();
  for (const g of groups) for (const id of g.ids) seen.add(id);
  const listed = Math.min(seen.size, totalEmails);
  return {
    listedEmails: listed,
    otherEmails: Math.max(0, totalEmails - listed),
    share: totalEmails ? listed / totalEmails : 0,
  };
}

// A safe Gmail search for one sender, or null if the address looks odd
// (then we keep the sampled IDs instead of searching).
export function senderQuery(email) {
  return /^[^\s"()<>]+@[^\s"()<>]+$/.test(email) ? `from:${email}` : null;
}
