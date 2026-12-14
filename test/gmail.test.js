// Tests for the Gmail client's rate limiter and retry rules. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createRateLimiter, isRetryable, isRateLimit, retryDelayMs } from '../src/gmail.js';

// A fake clock: sleep() moves time forward instantly.
function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
    elapsed: () => t,
  };
}

test('rate limiter never spends more than the budget per minute', async () => {
  const clock = fakeClock();
  const limiter = createRateLimiter({ unitsPerMinute: 5400, burst: 250, now: clock.now, sleep: clock.sleep });

  // 2,000 header requests at 5 units each = 10,000 units.
  for (let i = 0; i < 2000; i++) await limiter.take(5);

  // 250 units come from the burst; the other 9,750 at 5,400 per minute.
  const expectedMs = ((10000 - 250) / 5400) * 60000;
  assert.ok(Math.abs(clock.elapsed() - expectedMs) < 100, `elapsed ${clock.elapsed()} ms`);
});

test('rate limiter stays under Gmail’s 6,000 units in any one minute', async () => {
  const clock = fakeClock();
  const limiter = createRateLimiter({ unitsPerMinute: 5400, burst: 250, now: clock.now, sleep: clock.sleep });
  const spentAt = [];
  for (let i = 0; i < 3000; i++) {
    await limiter.take(5);
    spentAt.push(clock.now());
  }
  // Slide a 60-second window across every request time.
  let start = 0;
  for (let end = 0; end < spentAt.length; end++) {
    while (spentAt.at(end) - spentAt.at(start) >= 60000) start++;
    assert.ok((end - start + 1) * 5 <= 6000, `window ending at ${spentAt.at(end)} ms`);
  }
});

test('after being throttled the next request waits', async () => {
  const clock = fakeClock();
  const limiter = createRateLimiter({ unitsPerMinute: 6000, burst: 250, now: clock.now, sleep: clock.sleep });
  limiter.throttled(); // bucket emptied, speed now 4,200 units per minute
  await limiter.take(7);
  assert.equal(clock.elapsed(), 100); // 7 units at 70 units per second
});

test('isRetryable recognises Gmail rate limits, including 403s', () => {
  const quota403 = JSON.stringify({
    error: { code: 403, errors: [{ reason: 'rateLimitExceeded' }], status: 'PERMISSION_DENIED' },
  });
  assert.equal(isRetryable(403, quota403), true);
  assert.equal(isRetryable(403, '{"error":{"errors":[{"reason":"userRateLimitExceeded"}]}}'), true);
  assert.equal(isRetryable(429), true);
  assert.equal(isRetryable(503), true);

  // A real permission problem must not be retried forever.
  assert.equal(isRetryable(403, '{"error":{"errors":[{"reason":"insufficientPermissions"}]}}'), false);
  assert.equal(isRetryable(404), false);
  assert.equal(isRetryable(400), false);
});

test('retryDelayMs honours Retry-After, otherwise backs off up to 30 s', () => {
  const noJitter = () => 0;
  assert.equal(retryDelayMs(0, '7', noJitter), 7000);
  assert.equal(retryDelayMs(0, null, noJitter), 2000);
  assert.equal(retryDelayMs(1, null, noJitter), 4000);
  assert.equal(retryDelayMs(3, null, noJitter), 16000);
  assert.equal(retryDelayMs(10, null, noJitter), 30000);
});

test('isRateLimit separates rate limits from server errors', () => {
  assert.equal(isRateLimit(429), true);
  assert.equal(isRateLimit(403, '{"errors":[{"reason":"rateLimitExceeded"}]}'), true);
  assert.equal(isRateLimit(503), false);
});

test('limiter slows down 30% when throttled and recovers when calm', async () => {
  const clock = fakeClock();
  const limiter = createRateLimiter({ unitsPerMinute: 5400, minUnitsPerMinute: 1200, burst: 250, now: clock.now, sleep: clock.sleep });
  limiter.throttled();
  assert.equal(Math.round(limiter.unitsPerMinute), 3780);
  limiter.throttled();
  limiter.throttled();
  limiter.throttled();
  limiter.throttled();
  assert.equal(limiter.unitsPerMinute, 1200); // never below the floor

  // Calm for 30 s, then +10% at most every 10 s, capped at the maximum.
  await clock.sleep(29000);
  limiter.succeeded();
  assert.equal(limiter.unitsPerMinute, 1200);
  for (let i = 0; i < 40; i++) {
    await clock.sleep(10000);
    limiter.succeeded();
  }
  assert.equal(limiter.unitsPerMinute, 5400);
});

import { isScopeError } from '../src/gmail.js';
import { hasScopes, isAuthError, REQUIRED_SCOPES } from '../src/auth.js';

test('isScopeError recognises a token missing a permission', () => {
  const body = JSON.stringify({
    error: {
      code: 403,
      message: 'Request had insufficient authentication scopes.',
      errors: [{ reason: 'insufficientPermissions' }],
      details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
    },
  });
  assert.equal(isScopeError(403, body), true);
  assert.equal(isRetryable(403, body), false); // not a rate limit: don't wait, get a new token
  assert.equal(isScopeError(403, '{"errors":[{"reason":"rateLimitExceeded"}]}'), false);
});

test('hasScopes spots a read-only token', () => {
  assert.equal(hasScopes(['https://www.googleapis.com/auth/gmail.readonly']), false);
  assert.equal(hasScopes([...REQUIRED_SCOPES, 'openid']), true);
  assert.equal(hasScopes(undefined), true); // older Chrome doesn't report scopes
});

test('isAuthError covers expired tokens and missing permissions', () => {
  assert.equal(isAuthError({ code: 'AUTH_SCOPE' }), true);
  assert.equal(isAuthError({ code: 'AUTH_EXPIRED' }), true);
  assert.equal(isAuthError(new Error('other')), false);
});

import { trashMessages, restoreMessages } from '../src/gmail.js';
import { applyTrash } from '../src/select.js';

// A tiny fake Gmail that behaves like the real one: adding TRASH also
// removes INBOX, and removing TRASH does not bring INBOX back.
function fakeGmail(messages) {
  return async (url, init) => {
    assert.ok(url.endsWith('/messages/batchModify'));
    const body = JSON.parse(init.body);
    for (const id of body.ids) {
      const labels = messages.get(id);
      for (const l of body.removeLabelIds ?? []) labels.delete(l);
      for (const l of body.addLabelIds ?? []) labels.add(l);
      if (body.addLabelIds?.includes('TRASH')) labels.delete('INBOX');
    }
    return new Response(null, { status: 204 });
  };
}

test('Undo puts inbox emails back in the inbox and leaves archived ones archived', async () => {
  const messages = new Map([
    ['i1', new Set(['INBOX', 'CATEGORY_PROMOTIONS'])],
    ['i2', new Set(['INBOX'])],
    ['a1', new Set(['CATEGORY_PROMOTIONS'])], // archived before cleanup
  ]);
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeGmail(messages);
  try {
    const ids = ['i1', 'i2', 'a1'];
    await trashMessages('t', ids);
    for (const id of ids) assert.ok(messages.get(id).has('TRASH'));
    assert.ok(!messages.get('i1').has('INBOX')); // Gmail took them out of the inbox

    await restoreMessages('t', ids, { inboxIds: new Set(['i1', 'i2']) });
    assert.deepEqual([...messages.get('i1')].sort(), ['CATEGORY_PROMOTIONS', 'INBOX']);
    assert.deepEqual([...messages.get('i2')], ['INBOX']);
    assert.deepEqual([...messages.get('a1')], ['CATEGORY_PROMOTIONS']); // still archived, not dumped in the inbox
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('applyTrash keeps the inbox list in step', () => {
  const scan = {
    totalEmails: 3,
    groups: [],
    unreadIds: new Set(),
    inboxIds: new Set(['i1', 'i2']),
    categoryIds: {},
  };
  assert.deepEqual([...applyTrash(scan, ['i1']).inboxIds], ['i2']);
});
