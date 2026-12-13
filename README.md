# EmailDump

**Get rid of 1000s of emails in seconds.**

EmailDump is a free, open-source Chrome extension that scans your Gmail inbox, groups thousands of emails by sender and category, and (soon) lets you mass-delete what you don't want in a few clicks.

- **Private by design:** everything runs in your browser. Your emails never reach a server, because EmailDump doesn't have one.
- **No AI, no cost:** emails are sorted with simple rules, Gmail's own categories and sender grouping, so the extension can stay free for everyone.
- **Cleanup, not management:** scan, review, delete, done.

## Status

**Phase 1: prototype.** EmailDump can sign in, scan your newest emails (headers only), sort them into buckets and rank senders by email count, size or unread count. It is **read-only** and cannot change your inbox yet. Deleting arrives in Phase 2.

| Phase | Goal | Status |
| --- | --- | --- |
| 1. Prototype | Your inbox, grouped by sender | In progress |
| 2. Cleanup MVP | Select and trash safely, with protections | Planned |
| 3. Private beta | Up to 100 testers, submit for Google verification | Planned |
| 4. Public launch | Chrome Web Store | Planned |

## How it works

1. Sign in with Google through Chrome's identity API.
2. List message IDs with the Gmail API.
3. Fetch **headers only** (From, Subject, Date, List-Unsubscribe), labels and size. Email bodies are never downloaded.
4. Classify each email with ordered rules (`src/classify.js`). The first match wins: Protected, Promotions, Social, Newsletters, Notifications, Receipts, Other.
5. Group by sender in one pass (`src/group.js`) and rank senders.
6. Show buckets and senders in the app page.

Starred emails are always marked **Protected** and will never be suggested for deletion.

### Scan speed

Gmail allows each user 6,000 "quota units" per minute, and reading one email's headers costs 5 units. EmailDump budgets 90% of that, so scans run at about **1,000 emails per minute** (`src/gmail.js`). If Gmail still asks it to slow down, it pauses and retries automatically.

## Run it locally

You need Google Chrome, Node.js 18+ (for tests only) and a Google account.

### 1. Load the extension

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and pick this repository's folder.
3. Copy the **ID** shown on the EmailDump card. You need it in the next step. It stays the same as long as you load the extension from the same folder.

### 2. Create your Google OAuth client (one time)

1. Go to the [Google Cloud Console](https://console.cloud.google.com/) and create a project, for example `EmailDump Dev`.
2. **APIs & Services → Library:** search for **Gmail API** and click **Enable**.
3. **APIs & Services → OAuth consent screen:** choose **External** and fill in the app name and your email. Leave the app in **Testing**, and add your own Gmail address as a **test user**.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID:** choose application type **Chrome Extension** and paste the extension ID from step 1.
5. Copy the client ID it gives you (it ends in `.apps.googleusercontent.com`).
6. In `manifest.json`, replace `YOUR_CLIENT_ID.apps.googleusercontent.com` with your client ID.

> A Chrome extension's OAuth client ID is not a secret, so it's fine to commit. Never commit client *secrets*, `.pem` keys or tokens.

### 3. Try it

1. Back on `chrome://extensions`, click the reload icon on EmailDump.
2. Click the EmailDump icon in the toolbar. Pin it from the puzzle-piece menu if you don't see it.
3. Click **Scan my inbox** and approve the Google sign-in. Because the app is in Testing, Google shows an "unverified app" warning. That's expected for your own test project.

### Run the tests

```bash
npm test
```

The tests cover the pure logic (parsing, classification, grouping) and don't need Chrome or a Google account.

## Project structure

```
manifest.json        Extension configuration and permissions
src/background.js    Opens the app tab when the toolbar icon is clicked
src/auth.js          Google sign-in (chrome.identity)
src/gmail.js         Gmail API calls: list IDs, fetch headers, retries
src/parse.js         Raw Gmail message -> plain object
src/classify.js      Rule-based buckets
src/group.js         Group by sender, rank, bucket totals
app/                 The app page (HTML, CSS, JS)
test/                Unit tests (node --test)
```

## Contributing

Issues and pull requests are welcome. Please keep the core promises: no servers that touch email data, no selling or sharing data, and nothing permanently deleted without a clear confirmation.

## License

[MIT](LICENSE)
