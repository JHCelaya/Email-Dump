// Gmail API calls. Only email headers are fetched, never bodies.

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

// Headers we ask Gmail for. Everything else is skipped to keep scans fast.
const HEADERS = ['From', 'Subject', 'Date', 'List-Unsubscribe', 'List-Unsubscribe-Post'];

// Gmail charges "quota units" per call and allows 6,000 units per minute
// per user. Searching is cheap; reading an email's headers is not.
// Source: https://developers.google.com/workspace/gmail/api/reference/quota
export const COST = {
  list: 5, // one search page: up to 500 email IDs
  get: 20, // one email's headers
  batchModify: 50, // up to 1,000 emails at once: how we move mail to Trash
  trash: 20, // one email to Trash (fallback if batchModify won't do it)
};

// Gmail accepts at most 1,000 IDs per batchModify call.
export const BATCH_SIZE = 1000;

// We start at 90% of Gmail's limit and let the limiter adapt from there.
export const QUOTA_UNITS_PER_MINUTE = 5400;
const MIN_UNITS_PER_MINUTE = 1200;

// How many requests can be waiting on Gmail at once. The rate limiter,
// not this number, sets the actual speed.
const CONCURRENCY = 8;

// Temporary Google errors (5xx) are retried this many times. Rate limits
// are retried for as long as it takes: they always clear eventually.
const MAX_SERVER_ERROR_RETRIES = 8;

// ---------- helpers ----------

export function abortError() {
  const err = new Error('Scan stopped.');
  err.name = 'AbortError';
  return err;
}

function sleepFor(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(abortError());
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// ---------- adaptive rate limiting ----------

// Token bucket whose speed adapts: it slows down by 30% whenever Gmail
// pushes back, and speeds up by 10% at most every 10 s once things have
// been calm for 30 s, never above `unitsPerMinute`.
// `now` and `sleep` can be swapped out in tests.
export function createRateLimiter({
  unitsPerMinute,
  minUnitsPerMinute = unitsPerMinute / 4,
  burst,
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  let rate = unitsPerMinute; // units per minute right now
  let tokens = burst;
  let last = now();
  let lastThrottle = -Infinity;
  let lastIncrease = now();
  let queue = Promise.resolve();

  const perMs = () => rate / 60000;

  function refill() {
    const t = now();
    tokens = Math.min(burst, tokens + (t - last) * perMs());
    last = t;
  }

  // Calls are served in order, so one request can't starve the others.
  function take(units) {
    const turn = queue.then(async () => {
      refill();
      while (tokens < units) {
        await sleep(Math.ceil((units - tokens) / perMs()));
        refill();
      }
      tokens -= units;
    });
    queue = turn.catch(() => {});
    return turn;
  }

  // Gmail said "slow down": cut the speed and empty the bucket.
  function throttled() {
    refill();
    rate = Math.max(minUnitsPerMinute, rate * 0.7);
    tokens = 0;
    lastThrottle = now();
  }

  // A request went through: creep back up if it has been calm for a while.
  function succeeded() {
    const t = now();
    if (t - lastThrottle >= 30000 && t - lastIncrease >= 10000 && rate < unitsPerMinute) {
      refill();
      rate = Math.min(unitsPerMinute, rate * 1.1);
      lastIncrease = t;
    }
  }

  return {
    take,
    throttled,
    succeeded,
    get unitsPerMinute() {
      return rate;
    },
  };
}

// A small burst keeps the first minute's total under Gmail's limit.
const limiter = createRateLimiter({
  unitsPerMinute: QUOTA_UNITS_PER_MINUTE,
  minUnitsPerMinute: MIN_UNITS_PER_MINUTE,
  burst: 250,
});

// Current speed, for time estimates.
export function currentUnitsPerMinute() {
  return limiter.unitsPerMinute;
}

// ---------- retries ----------

// Gmail reports rate limits as 429, or as 403 with a rate-limit reason.
export function isRateLimit(status, bodyText = '') {
  if (status === 429) return true;
  return status === 403 && /rateLimitExceeded|userRateLimitExceeded|RATE_LIMIT_EXCEEDED|quotaExceeded/.test(bodyText);
}

// Gmail says the token doesn't carry a needed permission (scope).
export function isScopeError(status, bodyText = '') {
  return status === 403 && /insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficient authentication scopes/.test(bodyText);
}

export function isRetryable(status, bodyText = '') {
  return isRateLimit(status, bodyText) || status >= 500;
}

// Wait before retry number `attempt` (0-based): Retry-After if Gmail sent
// one, otherwise 2s, 4s, 8s, 16s, then 30s, plus a little randomness.
export function retryDelayMs(attempt, retryAfterHeader, random = Math.random) {
  const seconds = Number(retryAfterHeader);
  if (retryAfterHeader && Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  return Math.min(30000, 2000 * 2 ** attempt) + Math.floor(random() * 1000);
}

// The app can show a message while we wait out a rate limit.
let onWait = null;
let waitingUntil = 0;
export function setWaitListener(fn) {
  onWait = fn;
}

async function gmailFetch(token, path, cost, { signal, method = 'GET', body } = {}) {
  let serverErrors = 0;
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw abortError();
    await limiter.take(cost);
    if (signal?.aborted) throw abortError();

    const res = await fetch(`${API}${path}`, {
      method,
      signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (res.ok) {
      limiter.succeeded();
      const text = await res.text();
      return text ? JSON.parse(text) : {};
    }

    if (res.status === 401) {
      const err = new Error('Google sign-in expired.');
      err.code = 'AUTH_EXPIRED';
      throw err;
    }

    const text = await res.text();

    // The token is missing a permission (for example, a read-only token
    // saved before trashing existed). A fresh token fixes it.
    if (isScopeError(res.status, text)) {
      const err = new Error('Your Google sign-in is missing the permission EmailDump needs.');
      err.code = 'AUTH_SCOPE';
      throw err;
    }

    const rateLimited = isRateLimit(res.status, text);
    if (!rateLimited && !(res.status >= 500 && ++serverErrors <= MAX_SERVER_ERROR_RETRIES)) {
      const err = new Error(`Gmail API error ${res.status}: ${text}`);
      err.status = res.status;
      throw err;
    }

    if (rateLimited) limiter.throttled();
    const waitMs = retryDelayMs(Math.min(attempt, 4), res.headers.get('Retry-After'));
    waitingUntil = Math.max(waitingUntil, Date.now() + waitMs);
    onWait?.(waitingUntil - Date.now());
    await sleepFor(waitMs, signal);
    // Several requests can be waiting; clear the message after the last one.
    if (Date.now() >= waitingUntil) onWait?.(0);
  }
}

// ---------- API calls ----------

// All email IDs matching a Gmail search (`q`, e.g. "from:a@b.com" or
// "category:promotions"), newest first. Costs 5 units per 500 IDs.
// Leave `q` empty for the whole mailbox (spam and trash are excluded).
export async function listIds(token, { q = '', max = Infinity, signal, onPage } = {}) {
  const ids = [];
  let pageToken;
  do {
    const params = new URLSearchParams({ maxResults: String(Math.min(500, max - ids.length)) });
    if (q) params.set('q', q);
    if (pageToken) params.set('pageToken', pageToken);

    const page = await gmailFetch(token, `/messages?${params}`, COST.list, { signal });
    for (const m of page.messages ?? []) ids.push(m.id);
    pageToken = page.nextPageToken;
    onPage?.(ids.length);
  } while (pageToken && ids.length < max);
  return ids;
}

// Fetch headers, labels and size for one message.
export function getMessageMetadata(token, id, { signal } = {}) {
  const params = new URLSearchParams({ format: 'metadata' });
  for (const h of HEADERS) params.append('metadataHeaders', h);
  return gmailFetch(token, `/messages/${id}?${params}`, COST.get, { signal });
}

// Run `task` over `items` with a fixed number in flight.
export async function runPool(items, task, { concurrency = CONCURRENCY, signal } = {}) {
  let next = 0;
  async function worker() {
    while (next < items.length) {
      if (signal?.aborted) throw abortError();
      const i = next++;
      await task(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
}

// Fetch metadata for many messages. Results keep the order of `ids`.
export async function getManyMetadata(token, ids, { onProgress, signal } = {}) {
  const results = new Array(ids.length);
  let done = 0;
  await runPool(
    ids,
    async (id, i) => {
      results[i] = await getMessageMetadata(token, id, { signal });
      onProgress?.(++done, ids.length);
    },
    { signal }
  );
  return results;
}

// Seconds needed to spend `units` at the current speed.
export function estimateSeconds(units) {
  return Math.ceil((units / currentUnitsPerMinute()) * 60);
}

// ---------- Trash and restore ----------
// EmailDump only ever moves mail to Trash. Gmail keeps it there for 30 days
// and the user can restore it any time before then. Nothing here can delete
// permanently: the extension doesn't even ask for that permission.

function chunks(ids, size) {
  const out = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

// Does this error mean Gmail refused to set the TRASH label in bulk?
function isBulkTrashRefused(err) {
  return err.status === 400;
}

// Move (`toTrash` = true) or restore (`toTrash` = false) messages.
// Tries one batchModify call per 1,000 emails. If Gmail rejects the TRASH
// label in bulk, falls back to trashing one email at a time.
// Note: when TRASH is added, Gmail removes the INBOX label by itself. Taking
// TRASH off again does NOT bring INBOX back, so a restore must add INBOX
// (`addInbox`) for the emails that were in the inbox before.
// onProgress(done, total, method). Returns { done, method }.
// If it fails partway, the error carries `err.doneIds`: the IDs already moved.
async function moveTrash(token, ids, toTrash, { signal, onProgress, addInbox = false } = {}) {
  const doneIds = [];
  const report = (method) => onProgress?.(doneIds.length, ids.length, method);
  const label = toTrash
    ? { addLabelIds: ['TRASH'] }
    : { removeLabelIds: ['TRASH'], ...(addInbox ? { addLabelIds: ['INBOX'] } : {}) };

  try {
    let method = 'batch';
    const batches = chunks(ids, BATCH_SIZE);
    for (let b = 0; b < batches.length; b++) {
      const batch = batches[b];
      try {
        await gmailFetch(token, '/messages/batchModify', COST.batchModify, {
          signal,
          method: 'POST',
          body: { ...label, ids: batch },
        });
        doneIds.push(...batch);
        report(method);
      } catch (err) {
        // Only switch methods if the very first bulk call is refused.
        if (b > 0 || !isBulkTrashRefused(err)) throw err;
        method = 'single';
        break;
      }
    }

    if (method === 'single') {
      // Our own pool: on a failure, stop starting new requests but let the
      // ones in flight finish, so `doneIds` is exact when we report it.
      const action = toTrash ? 'trash' : 'untrash';
      const errors = [];
      let next = 0;
      const worker = async () => {
        while (next < ids.length && errors.length === 0) {
          if (signal?.aborted) {
            errors.push(abortError());
            return;
          }
          const id = ids[next++];
          try {
            await gmailFetch(token, `/messages/${id}/${action}`, COST.trash, { signal, method: 'POST' });
            doneIds.push(id);
            report(method);
          } catch (err) {
            errors.push(err);
            return;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker));
      if (errors.length) throw errors[0];
    }
    return { done: doneIds.length, method };
  } catch (err) {
    err.doneIds = [...doneIds];
    throw err;
  }
}

export function trashMessages(token, ids, options) {
  return moveTrash(token, ids, true, options);
}

// Take messages out of Trash. Those listed in `inboxIds` (the emails that
// were in the inbox before they were trashed) go back to the inbox; the rest
// return to wherever they were (All Mail, labels).
export async function restoreMessages(token, ids, { inboxIds = new Set(), signal, onProgress } = {}) {
  const toInbox = ids.filter((id) => inboxIds.has(id));
  const elsewhere = ids.filter((id) => !inboxIds.has(id));
  const done = [];
  const progressFrom = (offset) => (d, _t, m) => onProgress?.(offset + d, ids.length, m);
  try {
    await moveTrash(token, toInbox, false, { signal, addInbox: true, onProgress: progressFrom(0) });
    done.push(...toInbox);
    await moveTrash(token, elsewhere, false, { signal, onProgress: progressFrom(toInbox.length) });
    return { done: ids.length };
  } catch (err) {
    err.doneIds = [...done, ...(err.doneIds ?? [])];
    throw err;
  }
}
