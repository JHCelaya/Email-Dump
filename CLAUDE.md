# EmailDump: notes for Claude

Free, open-source Chrome extension (Manifest V3) that scans Gmail, groups emails by sender and bucket, and lets users bulk-delete. Plain JavaScript with ES modules, no build step and no dependencies.

## Rules

- **No servers, no AI calls.** All email data stays in the browser. Never add code that sends email data anywhere except the Gmail API. The one exception is `src/unsubscribe.js`: after the user confirms, it POSTs `List-Unsubscribe=One-Click` (RFC 8058) to the sender's own https unsubscribe URL, with no cookies or referrer, and nothing else. Only https and well-formed mailto entries from `parseUnsubscribe` may be used.
- **Headers only.** Fetch `format=metadata`, never email bodies.
- **Render untrusted text safely.** Email headers are untrusted: use `textContent` / `createElement`, never `innerHTML`.
- **Trash, never permanently delete.** The extension uses `gmail.modify` only, moves mail with `trashMessages` / `restoreMessages` in `src/gmail.js`, and never calls `delete`, `batchDelete` or empties Trash. Starred emails (`deletableIds` excludes them) are never trashed. Every trash action needs the confirm dialog. Gmail strips INBOX when TRASH is added, so restores must re-add INBOX for IDs in the scan's `inboxIds`.
- **Respect Gmail's quota.** Every Gmail call goes through `gmailFetch` in `src/gmail.js`, which applies the adaptive rate limiter (6,000 units/min per user; we start at 5,400) and retries 429s and rate-limit 403s. Unit costs live in `COST`: search page 5, read headers 20, batchModify 50.
- **Search, don't read.** Reading headers is 4x the cost of a 500-ID search page. Prefer `listIds` with a Gmail query; read headers only for the sample (`src/scan.js`).
- **Privacy policy.** `docs/privacy.md` must describe exactly what the extension reads, stores and sends. Update it (and its effective date) in the same change as any new data use, permission or network call.
- **First run.** The welcome dialog (`#welcome` in `app/app.html`) is the user-facing privacy promise. Keep it true whenever behaviour changes.
- **Keep logic pure.** `src/parse.js`, `src/classify.js`, `src/group.js` and `src/select.js` must not use `chrome.*`, `fetch` or the DOM, so they stay testable with `npm test`.
- Add or update tests in `test/` for any change to the pure logic.

## Commands

- `npm test`: run unit tests (Node 18+).
- `npm run package`: build `dist/emaildump-<version>.zip` for the Chrome Web Store. Strips `"key"` from the manifest; refuses a placeholder client ID. Files the extension needs must live in `app/`, `src/` or `icons/` (see `INCLUDE` in `scripts/package.js`).
- Load in Chrome: `chrome://extensions` → Developer mode → Load unpacked → this folder.
