// Smart scan: count the whole mailbox with cheap searches, read the headers
// of a small sample to discover senders, then count every sender exactly
// with one search each.
//
// Cost for an 89,000-email mailbox with a 1,000-email sample, roughly:
//   1. counting:  ~500 search pages x 5 units         ≈   2,500 units
//   2. sample:    1,000 headers x 20 units            ≈  20,000 units
//   3. senders:   ~400 searches x 5 units             ≈   2,000 units
// About 24,500 units, or 5 minutes, instead of 1.8 million units (5+ hours)
// to read every header.

import { listIds, getManyMetadata, runPool, COST, estimateSeconds } from './gmail.js';
import { parseMessage } from './parse.js';
import { spreadSample, buildSenderGroups, coverage, senderQuery } from './group.js';

// Gmail's own inbox categories, counted for the overview.
export const GMAIL_CATEGORIES = ['promotions', 'social', 'updates', 'forums'];

// Rough time for the header sample, for the UI.
export function estimateSampleSeconds(sampleSize) {
  return estimateSeconds(sampleSize * COST.get);
}

// onUpdate(state) is called whenever there is something new to show, so the
// app can render partial results. If the scan fails or is stopped, the last
// state passed to onUpdate is everything found so far.
export async function smartScan(token, { sampleSize = 1000, signal, onUpdate = () => {} } = {}) {
  const state = {
    stage: 'counting', // counting -> sampling -> senders -> done
    totalEmails: 0,
    unreadEmails: 0,
    starredEmails: 0,
    categories: {},
    sampleDone: 0,
    sampleTotal: 0,
    sendersDone: 0,
    sendersTotal: 0,
    groups: [],
    coverage: null,
    // ID sets, kept so totals can be updated after emails are trashed.
    unreadIds: new Set(),
    starredIds: new Set(),
    // Which emails are in the inbox, so Undo can put them back there.
    inboxIds: new Set(),
    categoryIds: {},
  };
  const emit = () => onUpdate({ ...state });

  // ---- 1. Count the mailbox with searches (IDs only, no reading) ----
  const allIds = await listIds(token, {
    signal,
    onPage: (n) => {
      state.totalEmails = n;
      emit();
    },
  });
  state.totalEmails = allIds.length;

  const unreadIds = new Set(await listIds(token, { q: 'is:unread', signal }));
  state.unreadIds = unreadIds;
  state.unreadEmails = unreadIds.size;
  const starredIds = new Set(await listIds(token, { q: 'is:starred', signal }));
  state.starredIds = starredIds;
  state.starredEmails = starredIds.size;
  state.inboxIds = new Set(await listIds(token, { q: 'in:inbox', signal }));
  emit();

  for (const c of GMAIL_CATEGORIES) {
    state.categoryIds[c] = new Set(await listIds(token, { q: `category:${c}`, signal }));
    state.categories[c] = state.categoryIds[c].size;
    emit();
  }

  if (allIds.length === 0) {
    state.stage = 'done';
    emit();
    return state;
  }

  // ---- 2. Read headers for a sample spread across the whole mailbox ----
  state.stage = 'sampling';
  const sampleIds = spreadSample(allIds, sampleSize);
  state.sampleTotal = sampleIds.length;
  emit();

  const raws = await getManyMetadata(token, sampleIds, {
    signal,
    onProgress: (done) => {
      state.sampleDone = done;
      if (done % 25 === 0) emit();
    },
  });
  const sampleMessages = raws.map(parseMessage);

  const senderIds = new Map();
  const rebuild = () => {
    state.groups = buildSenderGroups({ sampleMessages, senderIds, unreadIds, starredIds });
    state.coverage = coverage(state.groups, state.totalEmails);
  };
  rebuild();

  // ---- 3. Count every sampled sender exactly, biggest first ----
  state.stage = 'senders';
  const senders = state.groups.map((g) => g.email);
  state.sendersTotal = senders.length;
  emit();

  let lastEmit = 0;
  await runPool(
    senders,
    async (email) => {
      const q = senderQuery(email);
      if (q) senderIds.set(email, await listIds(token, { q, signal }));
      state.sendersDone++;
      // Re-ranking is cheap, but re-rendering hundreds of times is not.
      if (Date.now() - lastEmit > 500 || state.sendersDone === state.sendersTotal) {
        lastEmit = Date.now();
        rebuild();
        emit();
      }
    },
    { signal }
  );

  rebuild();
  state.stage = 'done';
  emit();
  return state;
}
