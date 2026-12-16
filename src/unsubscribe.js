// Sending one-click unsubscribe requests (RFC 8058), and remembering which
// senders the user has unsubscribed from.
//
// This is the ONLY place EmailDump contacts anyone other than Gmail, and only
// when the user confirms. It sends exactly what the standard asks for: a POST
// with the body "List-Unsubscribe=One-Click" to the sender's own unsubscribe
// address taken from their email. No cookies, no referrer, no email data.

const TIMEOUT_MS = 15000;
const CONCURRENCY = 4;

// Send one sender's one-click unsubscribe. The request is "no-cors": the
// sender's server gets it, but the browser won't let us read the reply, so
// success means "request delivered", which is what Gmail's button does too.
export async function oneClickUnsubscribe(url) {
  await fetch(url, {
    method: 'POST',
    mode: 'no-cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'List-Unsubscribe=One-Click',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

// Unsubscribe from many senders, a few at a time.
// onResult(group, ok) is called as each one finishes.
export async function oneClickUnsubscribeAll(groups, onResult) {
  let next = 0;
  const worker = async () => {
    while (next < groups.length) {
      const g = groups[next++];
      try {
        await oneClickUnsubscribe(g.unsubscribe.url);
        onResult(g, true);
      } catch (err) {
        console.warn('Unsubscribe request failed for', g.email, err);
        onResult(g, false);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, groups.length) }, worker));
}

// ---------- remembered unsubscribes (stored only in this browser) ----------

const KEY = 'unsubscribed';

function storage() {
  return globalThis.chrome?.storage?.local ?? null;
}

// Map of sender email -> { at: ISO date, method }
export async function loadUnsubscribed() {
  const store = storage();
  if (!store) return new Map();
  const data = await store.get(KEY);
  return new Map(Object.entries(data?.[KEY] ?? {}));
}

export async function rememberUnsubscribed(map) {
  const store = storage();
  if (!store) return;
  await store.set({ [KEY]: Object.fromEntries(map) });
}
