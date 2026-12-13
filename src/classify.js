// Rule-based classification. No AI model: rules are checked in priority
// order and the first match wins. Pure function, easy to test and tweak.

export const BUCKETS = [
  'Protected',
  'Promotions',
  'Social',
  'Newsletters',
  'Notifications',
  'Receipts',
  'Other',
];

// Emails the app should never suggest deleting.
// Gmail's IMPORTANT label is left out on purpose: Gmail applies it to so much
// mail that it would protect half the inbox.
export function isProtected(msg) {
  return msg.labels.includes('STARRED');
}

export function classify(msg) {
  return isProtected(msg) ? 'Protected' : classifyContent(msg);
}

// What kind of email this is, ignoring whether it's starred.
export function classifyContent(msg) {
  if (msg.labels.includes('CATEGORY_PROMOTIONS')) return 'Promotions';
  if (msg.labels.includes('CATEGORY_SOCIAL')) return 'Social';
  if (msg.listUnsubscribe) return 'Newsletters';
  if (/no-?reply|notifications?@|alerts?@/i.test(msg.fromEmail)) return 'Notifications';
  if (/\b(receipt|order|invoice|shipped|delivery)\b/i.test(msg.subject)) return 'Receipts';
  return 'Other';
}
