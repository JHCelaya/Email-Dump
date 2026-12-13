// Gmail API calls. Only email headers are fetched, never bodies.

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

// Headers we ask Gmail for. Everything else is skipped to keep scans fast.
const HEADERS = ['From', 'Subject', 'Date', 'List-Unsubscribe'];

// How many header requests run at the same time. Gmail allows roughly
// 50 header requests per second per user; 10 in flight stays well under that.
const CONCURRENCY = 10;

async function gmailFetch(token, path, attempt = 0) {
  const res = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  // Rate limited or a temporary Google error: wait, then retry with backoff.
  if ((res.status === 429 || res.status >= 500) && attempt < 5) {
    const waitMs = 500 * 2 ** attempt + Math.random() * 250;
    await new Promise((r) => setTimeout(r, waitMs));
    return gmailFetch(token, path, attempt + 1);
  }

  if (res.status === 401) {
    const err = new Error('Google sign-in expired.');
    err.code = 'AUTH_EXPIRED';
    throw err;
  }

  if (!res.ok) {
    throw new Error(`Gmail API error ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

// Collect up to `max` message IDs, newest first. Pass max = Infinity for all.
export async function listMessageIds(token, { max = 1000, onProgress } = {}) {
  const ids = [];
  let pageToken;
  do {
    const pageSize = Math.min(500, max - ids.length);
    const params = new URLSearchParams({ maxResults: String(pageSize) });
    if (pageToken) params.set('pageToken', pageToken);

    const page = await gmailFetch(token, `/messages?${params}`);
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
  return gmailFetch(token, `/messages/${id}?${params}`);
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
