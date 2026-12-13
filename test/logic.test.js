// Unit tests for the pure logic. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseFrom, parseMessage } from '../src/parse.js';
import { classify } from '../src/classify.js';
import { groupBySender, rankSenders, summarizeBuckets } from '../src/group.js';

// Build a parsed message with sensible defaults.
function msg(overrides = {}) {
  return {
    id: overrides.id ?? Math.random().toString(36).slice(2),
    from: '',
    fromName: '',
    fromEmail: 'someone@example.com',
    subject: '',
    date: '',
    listUnsubscribe: '',
    labels: [],
    sizeEstimate: 1000,
    ...overrides,
  };
}

test('parseFrom handles name + address, quoted names and bare addresses', () => {
  assert.deepEqual(parseFrom('Old Navy <Deals@OldNavy.com>'), { name: 'Old Navy', email: 'deals@oldnavy.com' });
  assert.deepEqual(parseFrom('"Smith, Jane" <jane@example.com>'), { name: 'Smith, Jane', email: 'jane@example.com' });
  assert.deepEqual(parseFrom('bob@example.com'), { name: '', email: 'bob@example.com' });
});

test('parseMessage reads headers, labels and size from a Gmail API message', () => {
  const parsed = parseMessage({
    id: 'abc',
    labelIds: ['UNREAD', 'CATEGORY_PROMOTIONS'],
    sizeEstimate: 4242,
    payload: {
      headers: [
        { name: 'From', value: 'Shop <news@shop.com>' },
        { name: 'Subject', value: '50% off today' },
        { name: 'List-Unsubscribe', value: '<mailto:unsub@shop.com>' },
      ],
    },
  });
  assert.equal(parsed.fromEmail, 'news@shop.com');
  assert.equal(parsed.fromName, 'Shop');
  assert.equal(parsed.subject, '50% off today');
  assert.equal(parsed.listUnsubscribe, '<mailto:unsub@shop.com>');
  assert.deepEqual(parsed.labels, ['UNREAD', 'CATEGORY_PROMOTIONS']);
  assert.equal(parsed.sizeEstimate, 4242);
});

test('classify follows rule priority', () => {
  assert.equal(classify(msg({ labels: ['STARRED', 'CATEGORY_PROMOTIONS'] })), 'Protected');
  assert.equal(classify(msg({ labels: ['CATEGORY_PROMOTIONS'] })), 'Promotions');
  assert.equal(classify(msg({ labels: ['CATEGORY_SOCIAL'] })), 'Social');
  assert.equal(classify(msg({ listUnsubscribe: '<mailto:x@y.com>' })), 'Newsletters');
  assert.equal(classify(msg({ fromEmail: 'no-reply@bank.com' })), 'Notifications');
  assert.equal(classify(msg({ fromEmail: 'noreply@app.io' })), 'Notifications');
  assert.equal(classify(msg({ subject: 'Your order has shipped' })), 'Receipts');
  assert.equal(classify(msg({ subject: 'Lunch tomorrow?' })), 'Other');
});

test('groupBySender counts, sums and ranks by email count', () => {
  const messages = [
    msg({ fromEmail: 'a@shop.com', labels: ['CATEGORY_PROMOTIONS', 'UNREAD'], sizeEstimate: 100 }),
    msg({ fromEmail: 'a@shop.com', labels: ['CATEGORY_PROMOTIONS'], sizeEstimate: 200 }),
    msg({ fromEmail: 'a@shop.com', labels: ['CATEGORY_PROMOTIONS', 'UNREAD'], sizeEstimate: 300 }),
    msg({ fromEmail: 'friend@mail.com', sizeEstimate: 50 }),
  ];
  const groups = groupBySender(messages);

  assert.equal(groups.length, 2);
  assert.equal(groups[0].email, 'a@shop.com');
  assert.equal(groups[0].count, 3);
  assert.equal(groups[0].unread, 2);
  assert.equal(groups[0].bytes, 600);
  assert.equal(groups[0].bucket, 'Promotions');
  assert.equal(groups[0].ids.length, 3);
  assert.equal(groups[1].bucket, 'Other');
});

test('starred emails are counted as protected but do not decide the bucket', () => {
  const groups = groupBySender([
    msg({ fromEmail: 'news@site.com', labels: ['STARRED'] }),
    msg({ fromEmail: 'news@site.com', listUnsubscribe: 'x' }),
    msg({ fromEmail: 'news@site.com', listUnsubscribe: 'x' }),
    msg({ fromEmail: 'mom@family.com', labels: ['STARRED'] }),
  ]);
  const news = groups.find((g) => g.email === 'news@site.com');
  const mom = groups.find((g) => g.email === 'mom@family.com');
  assert.equal(news.bucket, 'Newsletters');
  assert.equal(news.protectedCount, 1);
  assert.equal(mom.bucket, 'Protected');
});

test('rankSenders can sort by size', () => {
  const ranked = rankSenders(
    [
      { email: 'small@x.com', count: 10, bytes: 10, unread: 0 },
      { email: 'big@x.com', count: 1, bytes: 9999, unread: 0 },
    ],
    'bytes'
  );
  assert.equal(ranked[0].email, 'big@x.com');
});

test('summarizeBuckets totals per bucket and skips empty ones', () => {
  const groups = groupBySender([
    msg({ fromEmail: 'a@shop.com', labels: ['CATEGORY_PROMOTIONS'], sizeEstimate: 100 }),
    msg({ fromEmail: 'b@shop.com', labels: ['CATEGORY_PROMOTIONS'], sizeEstimate: 100 }),
    msg({ fromEmail: 'friend@mail.com', sizeEstimate: 5 }),
  ]);
  const summary = summarizeBuckets(groups);
  assert.deepEqual(
    summary.map((s) => [s.bucket, s.senders, s.count, s.bytes]),
    [
      ['Promotions', 2, 2, 200],
      ['Other', 1, 1, 5],
    ]
  );
});

test('grouping 50,000 emails is fast', () => {
  const messages = Array.from({ length: 50000 }, (_, i) =>
    msg({ id: String(i), fromEmail: `sender${i % 800}@x.com`, labels: i % 3 ? ['CATEGORY_PROMOTIONS'] : [] })
  );
  const t0 = performance.now();
  const groups = groupBySender(messages);
  const ms = performance.now() - t0;
  assert.equal(groups.length, 800);
  assert.ok(ms < 1000, `took ${ms.toFixed(0)} ms`);
});
