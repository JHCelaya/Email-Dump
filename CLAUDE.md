# EmailDump: notes for Claude

Free, open-source Chrome extension (Manifest V3) that scans Gmail, groups emails by sender and bucket, and lets users bulk-delete. Plain JavaScript with ES modules, no build step and no dependencies.

## Rules

- **No servers, no AI calls.** All email data stays in the browser. Never add code that sends email data anywhere except the Gmail API.
- **Headers only.** Fetch `format=metadata`, never email bodies.
- **Render untrusted text safely.** Email headers are untrusted: use `textContent` / `createElement`, never `innerHTML`.
- **Trash, never permanently delete.** Use the smallest Gmail scope that works. Phase 1 uses `gmail.readonly`; Phase 2 adds `gmail.modify` for trashing.
- **Respect Gmail's quota.** Every Gmail call goes through `gmailFetch` in `src/gmail.js`, which applies the adaptive rate limiter (6,000 units/min per user; we start at 5,400) and retries 429s and rate-limit 403s. Unit costs live in `COST`: search page 5, read headers 20, batchModify 50.
- **Search, don't read.** Reading headers is 4x the cost of a 500-ID search page. Prefer `listIds` with a Gmail query; read headers only for the sample (`src/scan.js`).
- **Keep logic pure.** `src/parse.js`, `src/classify.js` and `src/group.js` must not use `chrome.*`, `fetch` or the DOM, so they stay testable with `npm test`.
- Add or update tests in `test/` for any change to the pure logic.

## Commands

- `npm test`: run unit tests (Node 18+).
- Load in Chrome: `chrome://extensions` → Developer mode → Load unpacked → this folder.
