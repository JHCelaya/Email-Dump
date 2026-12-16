// Turns a raw Gmail API message into the plain object the rest of the app uses.
// Pure function: no Chrome or network code, so it can be unit tested.

function header(headers, name) {
  const h = headers.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : '';
}

// "Old Navy <deals@oldnavy.com>"  -> { name: 'Old Navy', email: 'deals@oldnavy.com' }
// "deals@oldnavy.com"             -> { name: '', email: 'deals@oldnavy.com' }
export function parseFrom(from) {
  const match = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (match) {
    return { name: match[1].trim(), email: match[2].trim().toLowerCase() };
  }
  return { name: '', email: from.trim().toLowerCase() };
}

// Reads a sender's unsubscribe options from the List-Unsubscribe header
// (RFC 2369) and List-Unsubscribe-Post (RFC 8058, "one-click").
//   "<mailto:unsub@x.com?subject=stop>, <https://x.com/u/abc>"
// Only https links and well-formed mailto addresses are kept, so a hostile
// header can't smuggle in javascript:, data: or plain http links.
// Returns null if the sender offers no usable way to unsubscribe, otherwise
//   { method: 'one-click' | 'link' | 'email', url, mailto: { to, subject, body } }
export function parseUnsubscribe(listUnsubscribe = '', listUnsubscribePost = '') {
  let url = null;
  let mailto = null;
  for (const [, raw] of listUnsubscribe.matchAll(/<([^>]+)>/g)) {
    const entry = raw.trim();
    if (!url && /^https:\/\//i.test(entry)) {
      try {
        url = new URL(entry).href;
      } catch {
        // not a valid URL: skip it
      }
    } else if (!mailto && /^mailto:/i.test(entry)) {
      try {
        const u = new URL(entry);
        const to = decodeURIComponent(u.pathname);
        if (/^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/.test(to)) {
          mailto = {
            to,
            subject: u.searchParams.get('subject') || 'unsubscribe',
            body: u.searchParams.get('body') || '',
          };
        }
      } catch {
        // not a valid mailto: skip it
      }
    }
  }
  if (!url && !mailto) return null;
  const oneClick = Boolean(url) && /List-Unsubscribe=One-Click/i.test(listUnsubscribePost);
  return { method: oneClick ? 'one-click' : url ? 'link' : 'email', url, mailto };
}

export function parseMessage(raw) {
  const headers = raw.payload?.headers ?? [];
  const from = header(headers, 'From');
  const { name, email } = parseFrom(from);

  return {
    id: raw.id,
    from,
    fromName: name,
    fromEmail: email,
    subject: header(headers, 'Subject'),
    date: header(headers, 'Date'),
    listUnsubscribe: header(headers, 'List-Unsubscribe'),
    unsubscribe: parseUnsubscribe(header(headers, 'List-Unsubscribe'), header(headers, 'List-Unsubscribe-Post')),
    labels: raw.labelIds ?? [],
    sizeEstimate: raw.sizeEstimate ?? 0,
  };
}
