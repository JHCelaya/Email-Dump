// EmailDump app page: runs the smart scan and renders results as they arrive.
// Email headers are untrusted text, so everything is rendered with
// textContent, never innerHTML.

import { getToken, clearToken, isAuthError } from '../src/auth.js';
import { setWaitListener, estimateSeconds, COST, trashMessages, restoreMessages } from '../src/gmail.js';
import { smartScan } from '../src/scan.js';
import { rankSenders, summarizeBuckets } from '../src/group.js';
import { summarizeSelection, topSelected, applyTrash, planUnsubscribe, gmailComposeUrl } from '../src/select.js';
import { oneClickUnsubscribeAll, loadUnsubscribed, rememberUnsubscribed } from '../src/unsubscribe.js';

const $ = (id) => document.getElementById(id);

const ui = {
  scan: null, // latest state from smartScan
  bucket: 'All',
  sortBy: 'count',
  controller: null, // AbortController for the running scan
  started: 0,
  selected: new Set(), // sender emails ticked for trashing
  busy: false, // true while moving emails to or from Trash
  lastAction: null, // { prev, ids } for Undo
  unsubscribed: new Map(), // sender email -> { at, method }, kept in this browser
};

// Above this many emails, the confirm dialog asks for an extra tick.
const BIG_TRASH = 10000;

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
  ui.selected.clear();
  ui.lastAction = null;
  $('done').hidden = true;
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
      if (!isAuthError(err)) throw err;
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
    renderActionBar();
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
    if (!(key in s.categories)) continue;
    // Most people never use Gmail's Forums tab: skip an empty one. The other
    // categories stay even at 0, since 0 after a cleanup is the good news.
    if (key === 'forums' && s.categories[key] === 0) continue;
    cards.push(stat(label, nf.format(s.categories[key])));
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
  renderActionBar();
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

  // Header checkbox: ticks every sender in the current filter that can be trashed.
  const selectable = ranked.filter(canSelect);
  const ticked = selectable.filter((g) => ui.selected.has(g.email)).length;
  const all = $('select-all');
  all.checked = selectable.length > 0 && ticked === selectable.length;
  all.indeterminate = ticked > 0 && ticked < selectable.length;
  all.disabled = selectable.length === 0 || ui.busy;
  all.onchange = () => {
    for (const g of selectable) {
      if (all.checked) ui.selected.add(g.email);
      else ui.selected.delete(g.email);
    }
    renderTable();
    renderActionBar();
  };

  const rows = ranked.slice(0, MAX_ROWS).map((g) => {
    const box = el('input', { type: 'checkbox', checked: ui.selected.has(g.email), disabled: !canSelect(g) || ui.busy });
    box.setAttribute('aria-label', `Select ${g.name || g.email}`);
    if (!g.exact) box.title = 'Still counting this sender';
    else if (g.deletableIds.length === 0) box.title = 'All of these emails are starred, so they are kept';
    box.addEventListener('change', () => {
      if (box.checked) ui.selected.add(g.email);
      else ui.selected.delete(g.email);
      renderTable();
      renderActionBar();
    });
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
      { className: ui.selected.has(g.email) ? 'selected' : '' },
      el('td', { className: 'check' }, box),
      senderCell,
      el('td', { textContent: g.bucket }),
      unsubscribeCell(g),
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
            el('td', { colSpan: 4, textContent: 'Everything else (senders not in the sample)' }),
            el('td', { className: 'num', textContent: nf.format(other) }),
            el('td', { colSpan: 2 })
          ),
        ]
      : [])
  );
}

// ---------- select and trash ----------

// Only fully counted senders with something that isn't starred can be picked.
function canSelect(g) {
  return g.exact && g.deletableIds.length > 0;
}

function selection() {
  return summarizeSelection(ui.scan?.groups ?? [], ui.selected);
}

function renderActionBar() {
  const sel = selection();
  $('action-bar').hidden = sel.senders === 0;
  if (sel.senders === 0) return;
  const parts = [`${plural(sel.emails, 'email')} from ${plural(sel.senders, 'sender')} · ~${formatBytes(sel.bytes)}`];
  $('selection-text').replaceChildren(
    parts[0],
    ...(sel.kept > 0 ? [el('span', { className: 'kept', textContent: ` · ${nf.format(sel.kept)} starred will be kept` })] : [])
  );
  $('trash').disabled = sel.emails === 0 || ui.busy || ui.controller !== null;

  const plan = planUnsubscribe(ui.scan.groups, ui.selected, ui.unsubscribed);
  const canUnsub = plan.oneClick.length + plan.link.length + plan.email.length;
  $('unsubscribe').textContent = canUnsub ? `Unsubscribe (${nf.format(canUnsub)})` : 'Unsubscribe';
  $('unsubscribe').disabled = canUnsub === 0 || ui.busy || ui.controller !== null;
  $('unsubscribe').title = canUnsub === 0 ? 'None of the selected senders offer an unsubscribe option you haven’t used yet' : '';
  $('trash').textContent = sel.emails ? `Move ${nf.format(sel.emails)} to Trash` : 'Move to Trash';
}

function setBusy(busy) {
  ui.busy = busy;
  $('scan').disabled = busy || ui.controller !== null;
  $('undo').disabled = busy;
  if (ui.scan) renderTable();
  renderActionBar();
}

function openConfirm() {
  const sel = selection();
  if (sel.emails === 0) return;
  const n = nf.format(sel.emails);

  $('confirm-title').textContent = `Move ${n} emails to Trash?`;
  $('confirm-kept').textContent =
    sel.kept > 0 ? `${plural(sel.kept, 'starred email')} from these senders will be kept.` : '';

  const { top, more } = topSelected(ui.scan.groups, ui.selected);
  $('confirm-senders').replaceChildren(
    ...top.map((g) => el('li', { textContent: `${g.name || g.email}: ${plural(g.deletableIds.length, 'email')}` })),
    ...(more > 0 ? [el('li', { textContent: `and ${plural(more, 'more sender')}` })] : [])
  );

  const big = sel.emails > BIG_TRASH;
  $('confirm-big').hidden = !big;
  $('confirm-big-check').checked = false;
  $('confirm-big-text').textContent = `I understand this moves ${n} emails to Trash.`;

  $('confirm-progress').hidden = true;
  $('confirm-cancel').disabled = false;
  $('confirm-go').textContent = `Move ${n} emails to Trash`;
  $('confirm-go').disabled = big;
  $('confirm').showModal();
}

// Run a trash or restore call, signing in again once if the token expired.
// Returns the IDs that actually moved; on failure, err.doneIds has them.
async function moveWithRetry(fn, ids, onProgress) {
  let token = await getToken({ interactive: true });
  try {
    await fn(token, ids, { onProgress });
    return ids;
  } catch (err) {
    if (!isAuthError(err)) throw err;
    const done = new Set(err.doneIds ?? []);
    await clearToken(token);
    token = await getToken({ interactive: true });
    const rest = ids.filter((id) => !done.has(id));
    try {
      await fn(token, rest, { onProgress: (d, t, m) => onProgress(done.size + d, ids.length, m) });
      return ids;
    } catch (err2) {
      err2.doneIds = [...done, ...(err2.doneIds ?? [])];
      throw err2;
    }
  }
}

function showDone(text, note, canUndo) {
  $('done').hidden = false;
  $('done-text').textContent = text;
  $('done-note').textContent = note;
  $('undo').hidden = !canUndo;
  $('done').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

const TRASH_NOTE =
  "They stay in Gmail's Trash for 30 days, and you can restore them until then. " +
  'Your storage comes back once they leave Trash: after 30 days, or right away if you empty Trash in Gmail.';

function onProgressIn(bar, status, verb) {
  return (done, total, method) => {
    $(bar).style.width = `${Math.round((done / Math.max(1, total)) * 100)}%`;
    const slow = method === 'single' ? ' Gmail is only allowing one email at a time, so this is slower.' : '';
    $(status).textContent = `${verb} ${nf.format(done)} of ${nf.format(total)}…${slow}`;
  };
}

async function confirmTrash() {
  const sel = selection();
  const prev = ui.scan;
  setBusy(true);
  $('confirm-go').disabled = true;
  $('confirm-cancel').disabled = true;
  $('confirm-big-check').disabled = true;
  $('confirm-progress').hidden = false;
  const onProgress = onProgressIn('confirm-bar', 'confirm-status', 'Moving to Trash:');
  onProgress(0, sel.emails, 'batch');

  let moved = [];
  let error = null;
  try {
    moved = await moveWithRetry(trashMessages, sel.ids, onProgress);
  } catch (err) {
    console.error(err);
    error = err;
    moved = err.doneIds ?? [];
  }

  if (moved.length > 0) {
    ui.scan = applyTrash(prev, moved);
    ui.lastAction = { prev, ids: moved };
  }
  ui.selected.clear();
  $('confirm-big-check').disabled = false;
  $('confirm').close();
  setBusy(false);
  render();

  if (error && moved.length === 0) {
    showError(`Nothing was moved to Trash. ${error.message}`);
  } else if (error) {
    showError(`Stopped early: ${error.message}`);
    showDone(`Moved ${plural(moved.length, 'email')} of ${nf.format(sel.emails)} to Trash before it stopped.`, TRASH_NOTE, true);
  } else {
    $('error').hidden = true;
    showDone(`Moved ${plural(moved.length, 'email')} to Trash.`, TRASH_NOTE, true);
  }
}

async function undo() {
  const action = ui.lastAction;
  if (!action) return;
  setBusy(true);
  $('done-text').textContent = `Restoring ${plural(action.ids.length, 'email')} from Trash…`;
  const onProgress = (done, total, method) => {
    const slow = method === 'single' ? ' (one at a time, this is slower)' : '';
    $('done-note').textContent = `Restored ${nf.format(done)} of ${nf.format(total)}…${slow}`;
  };

  try {
    // Emails that were in the inbox go back to the inbox, not just out of Trash.
    const restore = (token, ids, opts) => restoreMessages(token, ids, { ...opts, inboxIds: action.prev.inboxIds });
    await moveWithRetry(restore, action.ids, onProgress);
    ui.scan = action.prev;
    ui.lastAction = null;
    setBusy(false);
    render();
    showDone(`Restored ${plural(action.ids.length, 'email')} from Trash.`, 'Everything is back where it was.', false);
  } catch (err) {
    console.error(err);
    // Some came back: show the rest as still trashed, and keep Undo for them.
    const restored = new Set(err.doneIds ?? []);
    const still = action.ids.filter((id) => !restored.has(id));
    ui.scan = applyTrash(action.prev, still);
    ui.lastAction = { prev: action.prev, ids: still };
    setBusy(false);
    render();
    showError(`Undo stopped early: ${err.message}`);
    showDone(
      `Restored ${plural(restored.size, 'email')}. ${plural(still.length, 'email')} are still in Trash.`,
      'Try Undo again, or restore them from Trash in Gmail.',
      true
    );
  }
}

$('trash').addEventListener('click', openConfirm);
$('clear-selection').addEventListener('click', () => {
  ui.selected.clear();
  renderTable();
  renderActionBar();
});
$('confirm-cancel').addEventListener('click', () => $('confirm').close());
$('confirm-go').addEventListener('click', confirmTrash);
$('confirm-big-check').addEventListener('change', (e) => {
  $('confirm-go').disabled = !e.target.checked;
});
// Escape closes the dialog, except while emails are moving.
$('confirm').addEventListener('cancel', (e) => {
  if (ui.busy) e.preventDefault();
});
$('undo').addEventListener('click', undo);

// ---------- unsubscribe ----------

const METHOD_LABEL = { 'one-click': 'One-click', link: 'Web page', email: 'By email' };

function unsubscribeCell(g) {
  const done = ui.unsubscribed.get(g.email);
  if (done) {
    return el('td', {}, el('span', { className: 'unsub-tag done', textContent: done.method === 'one-click' ? '✓ Unsubscribed' : '✓ Link opened' }));
  }
  const label = g.unsubscribe ? METHOD_LABEL[g.unsubscribe.method] : '—';
  const td = el('td', {}, el('span', { className: 'unsub-tag', textContent: label }));
  if (!g.unsubscribe) td.title = 'This sender doesn’t offer an unsubscribe option';
  return td;
}

async function markUnsubscribed(g, method) {
  ui.unsubscribed.set(g.email, { at: new Date().toISOString(), method });
  try {
    await rememberUnsubscribed(ui.unsubscribed);
  } catch (err) {
    console.warn('Could not save unsubscribe list', err);
  }
}

let unsubPlan = null;
let unsubRunning = false;

function point(text) {
  return el('li', { textContent: text });
}

function openUnsubscribe() {
  unsubPlan = planUnsubscribe(ui.scan.groups, ui.selected, ui.unsubscribed);
  const { oneClick, link, email, none, already } = unsubPlan;
  const n = oneClick.length + link.length + email.length;
  if (n === 0) return;

  $('unsub-title').textContent = `Unsubscribe from ${plural(n, 'sender')}?`;
  const points = [];
  if (oneClick.length) {
    points.push(
      point(
        `${plural(oneClick.length, 'sender')} can be unsubscribed automatically. EmailDump sends each one its own one-click unsubscribe request, the same kind Gmail’s Unsubscribe button uses.`
      )
    );
  }
  if (link.length + email.length) {
    points.push(
      point(
        `${plural(link.length + email.length, 'sender')} need${link.length + email.length === 1 ? 's' : ''} one more step from you: open their unsubscribe page, or send a pre-filled unsubscribe email from Gmail.`
      )
    );
  }
  if (none.length) {
    points.push(point(`${plural(none.length, 'sender')} don’t offer a way to unsubscribe. You can still move their emails to Trash.`));
  }
  if (already.length) points.push(point(`You’ve already unsubscribed from ${plural(already.length, 'sender')}.`));
  points.push(point('Unsubscribing stops new emails. It doesn’t remove the ones you already have.'));
  $('unsub-points').replaceChildren(...points);
  $('unsub-points').hidden = false;

  $('unsub-results').hidden = true;
  $('unsub-hint').hidden = true;
  $('unsub-cancel').hidden = false;
  $('unsub-cancel').disabled = false;
  $('unsub-go').disabled = false;
  $('unsub-go').textContent = oneClick.length ? `Unsubscribe from ${plural(n, 'sender')}` : 'Continue';
  $('unsub-go').onclick = runUnsubscribe;
  $('unsub').showModal();
}

function resultRow(g) {
  const state = el('span', { className: 'state' });
  const li = el('li', {}, el('span', { className: 'who', textContent: g.name || g.email, title: g.email }), state);
  return { li, state };
}

// A button that opens the sender's page or a Gmail draft, then marks them.
function manualButton(g, row, kind) {
  const isEmail = kind === 'email';
  const btn = el('button', { className: 'secondary', type: 'button', textContent: isEmail ? 'Write unsubscribe email' : 'Open unsubscribe page' });
  btn.addEventListener('click', async () => {
    const url = isEmail ? gmailComposeUrl(g.unsubscribe.mailto) : g.unsubscribe.url;
    window.open(url, '_blank', 'noopener,noreferrer');
    btn.remove();
    row.state.className = 'state ok';
    row.state.textContent = isEmail ? 'Draft opened, press Send' : 'Page opened';
    await markUnsubscribed(g, kind);
    renderTable();
    renderActionBar();
  });
  return btn;
}

async function runUnsubscribe() {
  const { oneClick, link, email } = unsubPlan;
  unsubRunning = true;
  $('unsub-points').hidden = true;
  $('unsub-go').disabled = true;
  $('unsub-cancel').hidden = true;
  $('unsub-title').textContent = oneClick.length ? 'Unsubscribing…' : 'Finish unsubscribing';

  const rows = [];
  for (const g of oneClick) {
    const row = resultRow(g);
    row.state.textContent = 'Sending…';
    rows.push([g, row]);
  }
  const manual = [];
  for (const g of [...link, ...email]) {
    const row = resultRow(g);
    row.li.append(manualButton(g, row, g.unsubscribe.method));
    manual.push(row);
  }
  $('unsub-results').replaceChildren(...rows.map(([, r]) => r.li), ...manual.map((r) => r.li));
  $('unsub-results').hidden = false;

  const rowFor = new Map(rows);
  let sent = 0;
  let failed = 0;
  await oneClickUnsubscribeAll(oneClick, async (g, ok) => {
    const row = rowFor.get(g);
    if (ok) {
      sent++;
      row.state.className = 'state ok';
      row.state.textContent = '✓ Unsubscribed';
      await markUnsubscribed(g, 'one-click');
    } else {
      failed++;
      row.state.className = 'state bad';
      row.state.textContent = 'Couldn’t reach them';
      if (g.unsubscribe.url) row.li.append(manualButton(g, row, 'link'));
    }
    renderTable();
    renderActionBar();
  });

  unsubRunning = false;
  const parts = [];
  if (oneClick.length) parts.push(`Unsubscribed from ${plural(sent, 'sender')}.`);
  if (failed) parts.push(`${plural(failed, 'sender')} didn’t respond; try their page instead.`);
  $('unsub-title').textContent = oneClick.length ? 'Unsubscribe requests sent' : 'Finish unsubscribing';
  $('unsub-hint').textContent = [
    ...parts,
    manual.length ? 'Use the buttons to finish the rest.' : '',
    'Some senders take a few days to stop. Their existing emails are still here, and those senders are still selected, so you can move their emails to Trash next.',
  ]
    .filter(Boolean)
    .join(' ');
  $('unsub-hint').hidden = false;
  $('unsub-go').textContent = 'Done';
  $('unsub-go').disabled = false;
  $('unsub-go').onclick = () => $('unsub').close();
}

$('unsubscribe').addEventListener('click', openUnsubscribe);
$('unsub-cancel').addEventListener('click', () => $('unsub').close());
$('unsub').addEventListener('cancel', (e) => {
  if (unsubRunning) e.preventDefault();
});
$('unsub').addEventListener('close', () => {
  if (ui.scan?.groups.length) {
    renderTable();
    renderActionBar();
  }
});

// ---------- welcome ----------

async function welcomed() {
  try {
    const data = await globalThis.chrome?.storage?.local?.get('welcomed');
    return Boolean(data?.welcomed);
  } catch {
    return false;
  }
}

$('welcome-go').addEventListener('click', async () => {
  $('welcome').close();
  try {
    await globalThis.chrome?.storage?.local?.set({ welcomed: true });
  } catch {
    // Not fatal: the welcome screen just shows again next time.
  }
});
$('show-welcome').addEventListener('click', () => $('welcome').showModal());

(async () => {
  try {
    ui.unsubscribed = await loadUnsubscribed();
  } catch (err) {
    console.warn('Could not load unsubscribe list', err);
  }
  if (!(await welcomed())) $('welcome').showModal();
})();

// ---------- wire up ----------

$('scan').addEventListener('click', scan);
$('stop').addEventListener('click', () => ui.controller?.abort());
$('sort').addEventListener('change', (e) => {
  ui.sortBy = e.target.value;
  if (ui.scan?.groups.length) renderTable();
});
