// EmailDump app page: runs the scan and renders the results.
// Email headers are untrusted text, so everything is rendered with
// textContent, never innerHTML.

import { getToken, clearToken } from '../src/auth.js';
import { listMessageIds, getManyMetadata, setWaitListener, estimateScanSeconds } from '../src/gmail.js';
import { parseMessage } from '../src/parse.js';
import { groupBySender, rankSenders, summarizeBuckets } from '../src/group.js';

const $ = (id) => document.getElementById(id);

const state = {
  groups: [],
  bucket: 'All',
  sortBy: 'count',
};

// ---------- formatting ----------

const nf = new Intl.NumberFormat();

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

const plural = (n, word) => `${nf.format(n)} ${word}${n === 1 ? '' : 's'}`;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const child of children) node.append(child);
  return node;
}

// ---------- progress ----------

function setProgress(fraction, text) {
  $('progress-wrap').hidden = false;
  $('progress-bar').style.width = `${Math.round(fraction * 100)}%`;
  progressText = text;
  showStatus();
}

function formatDuration(seconds) {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} sec`;
  return `${Math.round(seconds / 60)} min`;
}

// Text shown under the progress bar, plus a note while Gmail makes us wait.
let progressText = '';
let waitNote = '';
function showStatus() {
  $('status').textContent = waitNote ? `${progressText} ${waitNote}` : progressText;
}

setWaitListener((ms) => {
  waitNote = ms > 0 ? `Gmail asked us to slow down, resuming in ${Math.ceil(ms / 1000)} sec…` : '';
  showStatus();
});

function showError(message) {
  $('error').hidden = false;
  $('error').textContent = message;
}

// ---------- scan ----------

async function runScan(token, max) {
  setProgress(0, 'Finding your emails…');
  const ids = await listMessageIds(token, {
    max,
    onProgress: (n) => setProgress(0.05, `Found ${nf.format(n)} emails…`),
  });

  if (ids.length === 0) return [];

  const raws = await getManyMetadata(token, ids, {
    onProgress: (done, total) =>
      setProgress(
        0.05 + 0.95 * (done / total),
        `Reading ${nf.format(done)} of ${nf.format(total)} emails… about ${formatDuration(estimateScanSeconds(total - done))} left.`
      ),
  });

  return raws.map(parseMessage);
}

async function scan() {
  $('scan').disabled = true;
  $('error').hidden = true;
  $('results').hidden = true;
  const max = Number($('limit').value);
  const started = performance.now();

  try {
    let token = await getToken({ interactive: true });
    let messages;
    try {
      messages = await runScan(token, max);
    } catch (err) {
      // An old cached token: drop it and try once more with a fresh one.
      if (err.code !== 'AUTH_EXPIRED') throw err;
      await clearToken(token);
      token = await getToken({ interactive: true });
      messages = await runScan(token, max);
    }

    state.groups = groupBySender(messages);
    state.bucket = 'All';
    const seconds = (performance.now() - started) / 1000;
    waitNote = '';
    setProgress(1, `Scanned ${nf.format(messages.length)} emails in ${formatDuration(seconds)}.`);
    render(messages.length);
  } catch (err) {
    console.error(err);
    showError(err.message || 'Something went wrong while scanning.');
  } finally {
    $('scan').disabled = false;
  }
}

// ---------- render ----------

function render(totalMessages) {
  $('results').hidden = false;

  const totalBytes = state.groups.reduce((sum, g) => sum + g.bytes, 0);
  $('summary').replaceChildren(
    el('strong', { textContent: nf.format(totalMessages) }),
    ' emails from ',
    el('strong', { textContent: nf.format(state.groups.length) }),
    ' senders, using about ',
    el('strong', { textContent: formatBytes(totalBytes) }),
    '.'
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
      textContent: `${plural(count, 'email')} · ${plural(senders, 'sender')} · ${formatBytes(bytes)}`,
    })
  );
  btn.setAttribute('role', 'tab');
  btn.setAttribute('aria-selected', String(state.bucket === name));
  btn.addEventListener('click', () => {
    state.bucket = name;
    renderBuckets();
    renderTable();
  });
  return btn;
}

function renderBuckets() {
  const summary = summarizeBuckets(state.groups);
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
  const visible = state.bucket === 'All' ? state.groups : state.groups.filter((g) => g.bucket === state.bucket);
  const ranked = rankSenders(visible, state.sortBy);

  $('table-title').textContent =
    state.bucket === 'All' ? `All senders (${nf.format(ranked.length)})` : `${state.bucket} (${plural(ranked.length, 'sender')})`;

  const rows = ranked.slice(0, MAX_ROWS).map((g) => {
    const senderCell = el(
      'td',
      {},
      el('div', { className: 'sender-name', textContent: g.name || g.email }),
      el('div', { className: 'sender-email', textContent: g.name ? g.email : '' })
    );
    if (g.protectedCount > 0) {
      senderCell.append(
        el('div', { className: 'protected', textContent: `${nf.format(g.protectedCount)} starred, will be kept` })
      );
    }
    return el(
      'tr',
      {},
      senderCell,
      el('td', { textContent: g.bucket }),
      el('td', { className: 'num', textContent: nf.format(g.count) }),
      el('td', { className: 'num', textContent: nf.format(g.unread) }),
      el('td', { className: 'num', textContent: formatBytes(g.bytes) })
    );
  });

  $('sender-rows').replaceChildren(...rows);
}

// ---------- wire up ----------

$('scan').addEventListener('click', scan);
$('sort').addEventListener('change', (e) => {
  state.sortBy = e.target.value;
  renderTable();
});
