// Tests for the Gmail client's rate limiter and retry rules. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createRateLimiter, isRetryable, retryDelayMs, estimateScanSeconds } from '../src/gmail.js';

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

test('drain makes the next request wait', async () => {
  const clock = fakeClock();
  const limiter = createRateLimiter({ unitsPerMinute: 6000, burst: 250, now: clock.now, sleep: clock.sleep });
  limiter.drain();
  await limiter.take(5);
  assert.equal(clock.elapsed(), 50); // 5 units at 100 units per second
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

test('retryDelayMs honours Retry-After, otherwise backs off up to 60 s', () => {
  const noJitter = () => 0;
  assert.equal(retryDelayMs(0, '7', noJitter), 7000);
  assert.equal(retryDelayMs(0, null, noJitter), 2000);
  assert.equal(retryDelayMs(1, null, noJitter), 4000);
  assert.equal(retryDelayMs(3, null, noJitter), 16000);
  assert.equal(retryDelayMs(10, null, noJitter), 60000);
});

test('estimateScanSeconds is about a minute per 1,000 emails', () => {
  assert.ok(estimateScanSeconds(1000) >= 50 && estimateScanSeconds(1000) <= 60);
  assert.ok(estimateScanSeconds(20000) > 1000 && estimateScanSeconds(20000) < 1200);
});
