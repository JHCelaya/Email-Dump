// Selecting senders to trash, and updating scan results after trashing.
// Pure functions: no Chrome, network or DOM code, so they can be unit tested.

import { rankSenders, coverage } from './group.js';

// What would be trashed if these senders were confirmed.
//   groups:   sender groups from the scan
//   selected: Set of sender emails the user ticked
// Starred emails are never included: only each sender's `deletableIds`.
export function summarizeSelection(groups, selected) {
  const ids = new Set();
  let senders = 0;
  let kept = 0;
  let bytes = 0;
  for (const g of groups) {
    if (!selected.has(g.email)) continue;
    senders++;
    kept += g.protectedCount;
    for (const id of g.deletableIds) ids.add(id);
    if (g.count > 0) bytes += (g.bytes / g.count) * g.deletableIds.length;
  }
  return { senders, emails: ids.size, kept, bytes: Math.round(bytes), ids: [...ids] };
}

// The biggest selected senders, for the confirmation dialog.
export function topSelected(groups, selected, n = 5) {
  const picked = rankSenders(
    groups.filter((g) => selected.has(g.email) && g.deletableIds.length > 0),
    'count'
  );
  return { top: picked.slice(0, n), more: Math.max(0, picked.length - n) };
}

// Scan results with `trashedIds` removed: sender counts, unread, sizes,
// mailbox totals and Gmail category counts all go down. Senders left with
// nothing disappear. Returns a new object; the old one is untouched, which
// is what Undo goes back to.
export function applyTrash(scan, trashedIds) {
  const trashed = trashedIds instanceof Set ? trashedIds : new Set(trashedIds);
  const keep = (id) => !trashed.has(id);
  const unreadIds = new Set([...scan.unreadIds].filter(keep));
  const inboxIds = new Set([...(scan.inboxIds ?? [])].filter(keep));

  const groups = [];
  for (const g of scan.groups) {
    const ids = g.ids.filter(keep);
    if (ids.length === 0) continue;
    const deletableIds = g.deletableIds.filter(keep);
    const protectedCount = ids.length - deletableIds.length;
    const avgBytes = g.count > 0 ? g.bytes / g.count : 0;
    groups.push({
      ...g,
      ids,
      deletableIds,
      count: ids.length,
      unread: ids.filter((id) => unreadIds.has(id)).length,
      protectedCount,
      bytes: Math.round(avgBytes * ids.length),
      bucket: protectedCount === ids.length ? 'Protected' : g.contentBucket ?? g.bucket,
    });
  }

  const categoryIds = {};
  const categories = {};
  for (const [c, set] of Object.entries(scan.categoryIds ?? {})) {
    categoryIds[c] = new Set([...set].filter(keep));
    categories[c] = categoryIds[c].size;
  }

  const totalEmails = Math.max(0, scan.totalEmails - trashed.size);
  return {
    ...scan,
    groups: rankSenders(groups, 'count'),
    totalEmails,
    unreadIds,
    unreadEmails: unreadIds.size,
    inboxIds,
    categoryIds,
    categories,
    coverage: coverage(groups, totalEmails),
  };
}
