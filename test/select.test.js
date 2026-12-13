// Tests for selecting senders and updating results after trashing.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { summarizeSelection, topSelected, applyTrash } from '../src/select.js';

function group(email, ids, { starred = [], bucket = 'Promotions', bytesEach = 100 } = {}) {
  return {
    email,
    name: email,
    bucket,
    contentBucket: bucket,
    count: ids.length,
    unread: 0,
    protectedCount: starred.length,
    bytes: ids.length * bytesEach,
    ids,
    deletableIds: ids.filter((id) => !starred.includes(id)),
    exact: true,
  };
}

function scanState() {
  const groups = [
    group('shop@x.com', ['a1', 'a2', 'a3', 'a4'], { starred: ['a4'] }),
    group('news@y.com', ['b1', 'b2'], { bucket: 'Newsletters', bytesEach: 50 }),
    group('mom@family.com', ['c1'], { starred: ['c1'], bucket: 'Protected' }),
  ];
  return {
    stage: 'done',
    totalEmails: 10,
    unreadIds: new Set(['a1', 'a2', 'b1', 'z9']),
    unreadEmails: 4,
    starredIds: new Set(['a4', 'c1']),
    starredEmails: 2,
    categoryIds: { promotions: new Set(['a1', 'a2', 'a3', 'a4']), social: new Set() },
    categories: { promotions: 4, social: 0 },
    groups,
    coverage: { listedEmails: 7, otherEmails: 3, share: 0.7 },
  };
}

test('summarizeSelection counts only non-starred emails and estimates size', () => {
  const s = scanState();
  const sel = summarizeSelection(s.groups, new Set(['shop@x.com', 'news@y.com']));
  assert.equal(sel.senders, 2);
  assert.equal(sel.emails, 5); // a1-a3 + b1-b2; a4 is starred
  assert.equal(sel.kept, 1);
  assert.equal(sel.bytes, 3 * 100 + 2 * 50);
  assert.deepEqual(sel.ids.sort(), ['a1', 'a2', 'a3', 'b1', 'b2']);
  assert.ok(!sel.ids.includes('a4'));
});

test('summarizeSelection never includes a fully starred sender', () => {
  const s = scanState();
  const sel = summarizeSelection(s.groups, new Set(['mom@family.com']));
  assert.equal(sel.emails, 0);
  assert.equal(sel.kept, 1);
});

test('summarizeSelection de-duplicates overlapping senders', () => {
  const groups = [group('a@x.com', ['m1', 'm2']), group('b@x.com', ['m2', 'm3'])];
  assert.equal(summarizeSelection(groups, new Set(['a@x.com', 'b@x.com'])).emails, 3);
});

test('topSelected lists the biggest selected senders first', () => {
  const s = scanState();
  const { top, more } = topSelected(s.groups, new Set(['shop@x.com', 'news@y.com', 'mom@family.com']), 1);
  assert.equal(top[0].email, 'shop@x.com');
  assert.equal(more, 1); // news; mom has nothing deletable
});

test('applyTrash updates senders, totals, unread and categories', () => {
  const before = scanState();
  const after = applyTrash(before, ['a1', 'a2', 'a3', 'b1', 'b2']);

  // News is gone; shop keeps only its starred email and becomes Protected.
  assert.deepEqual(after.groups.map((g) => g.email).sort(), ['mom@family.com', 'shop@x.com']);
  const shop = after.groups.find((g) => g.email === 'shop@x.com');
  assert.equal(shop.count, 1);
  assert.equal(shop.bucket, 'Protected');
  assert.deepEqual(shop.deletableIds, []);
  assert.equal(shop.bytes, 100);

  assert.equal(after.totalEmails, 5);
  assert.equal(after.unreadEmails, 1); // only z9 is left unread
  assert.equal(after.categories.promotions, 1);
  assert.equal(after.coverage.listedEmails, 2);
  assert.equal(after.coverage.otherEmails, 3);

  // The original is untouched, so Undo can go back to it.
  assert.equal(before.totalEmails, 10);
  assert.equal(before.groups.length, 3);
});

test('applyTrash with a partial result only removes what moved', () => {
  const after = applyTrash(scanState(), ['a1']);
  const shop = after.groups.find((g) => g.email === 'shop@x.com');
  assert.equal(shop.count, 3);
  assert.equal(shop.unread, 1);
  assert.equal(shop.bucket, 'Promotions');
});
