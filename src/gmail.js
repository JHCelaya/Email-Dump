// Gmail API calls. Only email headers are fetched, never bodies.

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

// Headers we ask Gmail for. Everything else is skipped to keep scans fast.
const HEADERS = ['From', 'Subject', 'Date', 'List-Unsubscribe'];

// Gmail charges "quota units" per call and allows 6,000 units per minute
// per user. We budget 90% of that so a scan never hits the limit.
// messages.list and messages.get both cost 5 units, so this is about
// 1,080 emails per minute.
export const QUOTA_UNITS_PER_MINUTE = 5400;
const COST = { list: 5, get: 5 };

// How many requests can be waiting on Gmail at once. The rate limiter,
// not this number, sets the actual speed.
const CONCURRENCY = 10;

const MAX_RETRIES = 8;

// ---------- rate limiting ----------

// Token bucket: refills at `unitsPerMinute`, holds at most `burst` units.
// `now` and `sleep` can be swapped out in tests.
export function createRateLimiter({
  unitsPerMinute,
  burst,
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  const perMs = unitsPerMinute / 60000;
  let tokens = burst;
  let last = now();
  let queue = Promise.resolve();

  function refill() {
    const t = now();
    tokens = Math.min(burst, tokens + (t - last) * perMs);
    last = t;
  }

  // Calls are served in order, so one request can't starve the others.
  function take(units) {
    const turn = queue.then(async () => {
      refill();
      while (tokens < units) {
        await sleep(Math.ceil((units - tokens) / perMs));
        refill();
      }
      tokens -= units;
    });
    queue = turn.catch(() => {});
    return turn;
  }

  // After Gmail says "slow down", empty the bucket so we pause too.
  function drain() {
    refill();
    tokens = 0;
  }

  return { take, drain };
}

// A small burst keeps the first minute's total under Gmail's limit:
// 250 + 5,400 = 5,650 units, below 6,000.
const limiter = createRateLimiter({ unitsPerMinute: QUOTA_UNITS_PER_MINUTE, burst: 250 });

// ---------- retries ----------

// Gmail reports rate limits as 429, or as 403 with a rate-limit reason.
export function isRetryable(status, bodyText = '') {
  if (status === 429 || status >= 500) return true;
  if (status === 403) {
    return /rateLimitExceeded|userRateLimitExceeded|RATE_LIMIT_EXCEEDED|quotaExceeded/.test(bodyText);
  }
  return false;
}

// Wait before retry number `attempt` (0-based): Retry-After if Gmail sent
// one, otherwise 2s, 4s, 8s, ... capped at 60s, plus a little randomness.
export function retryDelayMs(attempt, retryAfterHeader, random = Math.random) {
  const seconds = Number(retryAfterHeader);
  if (retryAfterHeader && Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  return Math.min(60000, 2000 * 2 ** attempt) + Math.floor(random() * 1000);
}

// The app can show a message while we wait out a rate limit.
let onWait = null;
let waitingUntil = 0;
export function setWaitListener(fn) {
  onWait = fn;
}

async function gmailFetch(token, path, cost) {
  for (let attempt = 0; ; attempt++) {
    await limiter.take(cost);
    const res = await fetch(`${API}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (res.ok) return res.json();

    if (res.status === 401) {
      const err = new Error('Google sign-in expired.');
      err.code = 'AUTH_EXPIRED';
      throw err;
    }

    const body = await res.text();
    if (isRetryable(res.status, body) && attempt < MAX_RETRIES) {
      const waitMs = retryDelayMs(attempt, res.headers.get('Retry-After'));
      limiter.drain();
      waitingUntil = Math.max(waitingUntil, Date.now() + waitMs);
      onWait?.(waitingUntil - Date.now());
      await new Promise((r) => setTimeout(r, waitMs));
      // Several requests can be waiting; clear the message after the last one.
      if (Date.now() >= waitingUntil) onWait?.(0);
      continue;
    }

    if (isRetryable(res.status, body)) {
      throw new Error('Gmail kept asking us to slow down. Wait a minute, then scan again.');
    }
    throw new Error(`Gmail API error ${res.status}: ${body}`);
  }
}

// ---------- API calls ----------

// Collect up to `max` message IDs, newest first. Pass max = Infinity for all.
export async function listMessageIds(token, { max = 1000, onProgress } = {}) {
  const ids = [];
  let pageToken;
  do {
    const pageSize = Math.min(500, max - ids.length);
    const params = new URLSearchParams({ maxResults: String(pageSize) });
    if (pageToken) params.set('pageToken', pageToken);

    const page = await gmailFetch(token, `/messages?${params}`, COST.list);
    for (const m of page.messages ?? []) ids.push(m.id);
    pageToken = page.nextPageToken;
    onProgress?.(ids.length);
  } while (pageToken && ids.length < max);
  return ids;
}

// Fetch headers, labels and size for one message.
export function getMessageMetadata(token, id) {
  const params = new URLSearchParams({ format: 'metadata' });
  for (const h of HEADERS) params.append('metadataHeaders', h);
  return gmailFetch(token, `/messages/${id}?${params}`, COST.get);
}

// Fetch metadata for many messages with a fixed number in flight.
// Results keep the same order as `ids`.
export async function getManyMetadata(token, ids, { onProgress } = {}) {
  const results = new Array(ids.length);
  let next = 0;
  let done = 0;

  async function worker() {
    while (next < ids.length) {
      const i = next++;
      results[i] = await getMessageMetadata(token, ids[i]);
      done++;
      onProgress?.(done, ids.length);
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

// Rough scan time for `count` emails at our budgeted speed, in seconds.
export function estimateScanSeconds(count) {
  const units = count * COST.get + Math.ceil(count / 500) * COST.list;
  return Math.ceil((units / QUOTA_UNITS_PER_MINUTE) * 60);
}
