// Tests for reading unsubscribe headers and planning unsubscribes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseUnsubscribe, parseMessage } from '../src/parse.js';
import { groupBySender, buildSenderGroups } from '../src/group.js';
import { planUnsubscribe, gmailComposeUrl } from '../src/select.js';

test('one-click when an https link and List-Unsubscribe-Post are both present', () => {
  const u = parseUnsubscribe('<mailto:u@shop.com?subject=stop>, <https://shop.com/u/abc123>', 'List-Unsubscribe=One-Click');
  assert.equal(u.method, 'one-click');
  assert.equal(u.url, 'https://shop.com/u/abc123');
  assert.deepEqual(u.mailto, { to: 'u@shop.com', subject: 'stop', body: '' });
});

test('an https link without the one-click header is a link to open', () => {
  const u = parseUnsubscribe('<https://news.site/unsubscribe?id=9>');
  assert.equal(u.method, 'link');
});

test('mailto only is an email to send', () => {
  const u = parseUnsubscribe('<mailto:leave-123@lists.example.org>');
  assert.equal(u.method, 'email');
  assert.equal(u.mailto.to, 'leave-123@lists.example.org');
  assert.equal(u.mailto.subject, 'unsubscribe');
});

test('unsafe or malformed entries are ignored', () => {
  assert.equal(parseUnsubscribe('<javascript:alert(1)>'), null);
  assert.equal(parseUnsubscribe('<http://plain.example.com/u>'), null); // not https
  assert.equal(parseUnsubscribe('<data:text/html,hi>'), null);
  assert.equal(parseUnsubscribe('<mailto:not-an-address>'), null);
  assert.equal(parseUnsubscribe(''), null);
  // one-click header on its own isn't enough without an https link
  assert.equal(parseUnsubscribe('<mailto:a@b.co>', 'List-Unsubscribe=One-Click').method, 'email');
});

test('each sender keeps the unsubscribe option from their newest email', () => {
  const raw = (id, date, link) => ({
    id,
    labelIds: [],
    sizeEstimate: 100,
    payload: {
      headers: [
        { name: 'From', value: 'Shop <deals@shop.com>' },
        { name: 'Date', value: date },
        { name: 'List-Unsubscribe', value: `<${link}>` },
        { name: 'List-Unsubscribe-Post', value: 'List-Unsubscribe=One-Click' },
      ],
    },
  });
  const messages = [
    raw('old', 'Mon, 1 Jan 2024 10:00:00 +0000', 'https://shop.com/u/old-token'),
    raw('new', 'Fri, 1 Nov 2026 10:00:00 +0000', 'https://shop.com/u/new-token'),
  ].map(parseMessage);

  const [g] = groupBySender(messages);
  assert.equal(g.unsubscribe.url, 'https://shop.com/u/new-token');
  assert.equal(g.unsubscribeTime, undefined); // internal field not exposed

  const [built] = buildSenderGroups({ sampleMessages: messages, senderIds: new Map([['deals@shop.com', ['old', 'new', 'x']]]) });
  assert.equal(built.unsubscribe.method, 'one-click');
});

test('planUnsubscribe sorts selected senders by method', () => {
  const g = (email, unsubscribe) => ({ email, unsubscribe });
  const groups = [
    g('a@x.com', { method: 'one-click' }),
    g('b@x.com', { method: 'link' }),
    g('c@x.com', { method: 'email' }),
    g('d@x.com', null),
    g('e@x.com', { method: 'one-click' }),
    g('f@x.com', { method: 'one-click' }), // not selected
  ];
  const plan = planUnsubscribe(groups, new Set(['a@x.com', 'b@x.com', 'c@x.com', 'd@x.com', 'e@x.com']), new Set(['e@x.com']));
  assert.deepEqual(plan.oneClick.map((x) => x.email), ['a@x.com']);
  assert.deepEqual(plan.link.map((x) => x.email), ['b@x.com']);
  assert.deepEqual(plan.email.map((x) => x.email), ['c@x.com']);
  assert.deepEqual(plan.none.map((x) => x.email), ['d@x.com']);
  assert.deepEqual(plan.already.map((x) => x.email), ['e@x.com']);
});

test('gmailComposeUrl pre-fills a Gmail draft', () => {
  const url = new URL(gmailComposeUrl({ to: 'leave@lists.org', subject: 'unsubscribe', body: '' }));
  assert.equal(url.origin, 'https://mail.google.com');
  assert.equal(url.searchParams.get('to'), 'leave@lists.org');
  assert.equal(url.searchParams.get('su'), 'unsubscribe');
  assert.equal(url.searchParams.get('view'), 'cm');
});
