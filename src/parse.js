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
    labels: raw.labelIds ?? [],
    sizeEstimate: raw.sizeEstimate ?? 0,
  };
}
