// EmailDump app page: runs the smart scan and renders results as they arrive.
// Email headers are untrusted text, so everything is rendered with
// textContent, never innerHTML.

import { getToken, clearToken } from '../src/auth.js';
import { setWaitListener, estimateSeconds, COST } from '../src/gmail.js';
import { smartScan } from '../src/scan.js';
import { rankSenders, summarizeBuckets } from '../src/group.js';

const $ = (id) => document.getElementById(id);

const ui = {
  scan: null, // latest state from smartScan
  bucket: 'All',
  sortBy: 'count',
  controller: null, // AbortController for the running scan
  started: 0,
};

// ---------- formatting ----------

const nf = new Intl.NumberFormat();
const plural = (n, word) => `${nf.format(n)} ${word}${n === 1 ? '' : 's'}`;

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`;
}

function formatDuration(seconds) {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} sec`;
  return `${Math.round(seconds / 60)} min`;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const child of children) node.append(child);
  return node;
}

// ---------- progress ----------

let progressText = '';
let waitNote = '';
function showStatus() {
  $('status').textContent = waitNote ? `${progressText} ${waitNote}` : progressText;
}

setWaitListener((ms) => {
  waitNote = ms > 0 ? `Gmail asked us to slow down, resuming in ${Math.ceil(ms / 1000)} sec…` : '';
  showStatus();
});

const STAGES = ['counting', 'sampling', 'senders'];

function renderProgress(s) {
  $('progress-wrap').hidden = false;
  const current = STAGES.indexOf(s.stage);
  STAGES.forEach((stage, i) => {
    const li = $(`step-${stage}`);
    li.classList.toggle('done', s.stage === 'done' || i < current);
    li.classList.toggle('active', i === current);
  });

  let fraction = 0;
  if (s.stage === 'counting') {
    fraction = 0.02;
    progressText = `Counting your mailbox… ${plural(s.totalEmails, 'email')} so far.`;
  } else if (s.stage === 'sampling') {
    fraction = 0.1 + 0.75 * (s.sampleDone / Math.max(1, s.sampleTotal));
    const left = estimateSeconds((s.sampleTotal - s.sampleDone) * COST.get);
    progressText = `Reading ${nf.format(s.sampleDone)} of ${nf.format(s.sampleTotal)} sample emails… about ${formatDuration(left)} left.`;
  } else if (s.stage === 'senders') {
    fraction = 0.85 + 0.15 * (s.sendersDone / Math.max(1, s.sendersTotal));
    progressText = `Counting each sender exactly: ${nf.format(s.sendersDone)} of ${nf.format(s.sendersTotal)}…`;
  } else if (s.stage === 'done') {
    fraction = 1;
    progressText = `Done in ${formatDuration((performance.now() - ui.started) / 1000)}.`;
  }
  $('progress-bar').style.width = `${Math.round(fraction * 100)}%`;
  showStatus();
}

function showError(message) {
  $('error').hidden = false;
  $('error').textContent = message;
}

// ---------- scan ----------

async function scan() {
  $('scan').disabled = true;
  $('stop').hidden = false;
  $('error').hidden = true;
  $('results').hidden = true;
  $('overview').hidden = true;
  ui.scan = null;
  ui.bucket = 'All';
  ui.started = performance.now();
  ui.controller = new AbortController();
  waitNote = '';

  const sampleSize = Number($('sample').value);
  const onUpdate = (s) => {
    ui.scan = s;
    renderProgress(s);
    render();
  };

  try {
    let token = await getToken({ interactive: true });
    try {
      await smartScan(token, { sampleSize, signal: ui.controller.signal, onUpdate });
    } catch (err) {
      // An old cached token: drop it and start again with a fresh one.
      if (err.code !== 'AUTH_EXPIRED') throw err;
      await clearToken(token);
      token = await getToken({ interactive: true });
      await smartScan(token, { sampleSize, signal: ui.controller.signal, onUpdate });
    }
  } catch (err) {
    // Whatever was found before the problem stays on screen.
    const partial = ui.scan && ui.scan.groups.length > 0;
    if (err.name === 'AbortError') {
      showError(partial ? 'Scan stopped. Showing what was found so far.' : 'Scan stopped.');
    } else {
      console.error(err);
      const msg = err.message || 'Something went wrong while scanning.';
      showError(partial ? `${msg} Showing what was found so far.` : msg);
    }
  } finally {
    $('scan').disabled = false;
    $('stop').hidden = true;
    ui.controller = null;
    waitNote = '';
    showStatus();
  }
}

// ---------- render ----------

function stat(label, value) {
  return el('div', { className: 'stat' }, el('span', { className: 'label', textContent: label }), el('span', { className: 'value', textContent: value }));
}

function renderOverview(s) {
  if (!s.totalEmails) return;
  $('overview').hidden = false;
  const cards = [
    stat('Emails in your mailbox', nf.format(s.totalEmails)),
    stat('Unread', nf.format(s.unreadEmails)),
    stat('Starred (always kept)', nf.format(s.starredEmails)),
  ];
  const names = { promotions: 'Gmail Promotions', social: 'Gmail Social', updates: 'Gmail Updates', forums: 'Gmail Forums' };
  for (const [key, label] of Object.entries(names)) {
    if (key in s.categories) cards.push(stat(label, nf.format(s.categories[key])));
  }
  $('overview').replaceChildren(...cards);
}

function render() {
  const s = ui.scan;
  if (!s) return;
  renderOverview(s);
  if (!s.groups.length) return;

  $('results').hidden = false;
  const c = s.coverage;
  $('summary').replaceChildren(
    'These ',
    el('strong', { textContent: plural(s.groups.length, 'sender') }),
    ' account for ',
    el('strong', { textContent: nf.format(c.listedEmails) }),
    ` of your ${nf.format(s.totalEmails)} emails (`,
    el('strong', { textContent: `${Math.round(c.share * 100)}%` }),
    ').'
  );
  renderBuckets();
  renderTable();
}

function bucketButton(name, count, senders, bytes) {
  const btn = el(
    'button',
    { className: 'bucket', type: 'button' },
    el('span', { className: 'name', textContent: name }),
    el('span', {
      className: 'meta',
      textContent: `${plural(count, 'email')} · ${plural(senders, 'sender')} · ~${formatBytes(bytes)}`,
    })
  );
  btn.setAttribute('role', 'tab');
  btn.setAttribute('aria-selected', String(ui.bucket === name));
  btn.addEventListener('click', () => {
    ui.bucket = name;
    renderBuckets();
    renderTable();
  });
  return btn;
}

function renderBuckets() {
  const summary = summarizeBuckets(ui.scan.groups);
  const all = summary.reduce(
    (acc, t) => ({ count: acc.count + t.count, senders: acc.senders + t.senders, bytes: acc.bytes + t.bytes }),
    { count: 0, senders: 0, bytes: 0 }
  );
  $('buckets').replaceChildren(
    bucketButton('All', all.count, all.senders, all.bytes),
    ...summary.map((t) => bucketButton(t.bucket, t.count, t.senders, t.bytes))
  );
}

// Rendering thousands of rows makes the page sluggish; show the top ones.
const MAX_ROWS = 500;

function renderTable() {
  const s = ui.scan;
  const visible = ui.bucket === 'All' ? s.groups : s.groups.filter((g) => g.bucket === ui.bucket);
  const ranked = rankSenders(visible, ui.sortBy);

  $('table-title').textContent =
    ui.bucket === 'All' ? `All senders (${nf.format(ranked.length)})` : `${ui.bucket} (${plural(ranked.length, 'sender')})`;

  const rows = ranked.slice(0, MAX_ROWS).map((g) => {
    const senderCell = el(
      'td',
      {},
      el('div', { className: 'sender-name', textContent: g.name || g.email }),
      el('div', { className: 'sender-email', textContent: g.name ? g.email : '' })
    );
    if (g.protectedCount > 0) {
      senderCell.append(el('div', { className: 'protected', textContent: `${nf.format(g.protectedCount)} starred, will be kept` }));
    }
    const countCell = g.exact
      ? el('td', { className: 'num', textContent: nf.format(g.count) })
      : el('td', { className: 'num pending', textContent: 'counting…' });
    return el(
      'tr',
      {},
      senderCell,
      el('td', { textContent: g.bucket }),
      countCell,
      el('td', { className: g.exact ? 'num' : 'num pending', textContent: g.exact ? nf.format(g.unread) : '…' }),
      el('td', { className: 'num', textContent: g.exact ? `~${formatBytes(g.bytes)}` : '…' })
    );
  });
  $('sender-rows').replaceChildren(...rows);

  // The long tail: senders the sample didn't catch.
  const other = s.stage === 'done' && ui.bucket === 'All' ? s.coverage.otherEmails : 0;
  $('sender-foot').replaceChildren(
    ...(other > 0
      ? [
          el(
            'tr',
            {},
            el('td', { colSpan: 2, textContent: 'Everything else (senders not in the sample)' }),
            el('td', { className: 'num', textContent: nf.format(other) }),
            el('td', { colSpan: 2 })
          ),
        ]
      : [])
  );
}

// ---------- wire up ----------

$('scan').addEventListener('click', scan);
$('stop').addEventListener('click', () => ui.controller?.abort());
$('sort').addEventListener('change', (e) => {
  ui.sortBy = e.target.value;
  if (ui.scan?.groups.length) renderTable();
});
