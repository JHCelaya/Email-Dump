# EmailDump

**Get rid of 1000s of emails in seconds.**

EmailDump is a free, open-source Chrome extension that scans your Gmail inbox, groups thousands of emails by sender and category, and (soon) lets you mass-delete what you don't want in a few clicks.

- **Private by design:** everything runs in your browser. Your emails never reach a server, because EmailDump doesn't have one.
- **No AI, no cost:** emails are sorted with simple rules, Gmail's own categories and sender grouping, so the extension can stay free for everyone.
- **Cleanup, not management:** scan, review, delete, done.

## Status

**Phase 1: prototype.** EmailDump can sign in, smart-scan your whole mailbox, sort senders into buckets and rank them by email count, size or unread count. It is **read-only** and cannot change your inbox yet. Deleting arrives in Phase 2.

| Phase | Goal | Status |
| --- | --- | --- |
| 1. Prototype | Your inbox, grouped by sender | In progress |
| 2. Cleanup MVP | Select and trash safely, with protections | Planned |
| 3. Private beta | Up to 100 testers, submit for Google verification | Planned |
| 4. Public launch | Chrome Web Store | Planned |

## How it works: smart scan

Gmail limits each user to 6,000 "quota units" per minute. Reading one email's headers costs 20 units, so reading every header in a big mailbox would take hours (89,000 emails is about 5 hours). Searching is far cheaper: 5 units returns up to 500 email IDs. EmailDump's smart scan leans on searches:

1. **Count the mailbox:** search for every email, unread, starred and each Gmail category to get totals. No emails are read.
2. **Find senders from a sample:** read the headers of a sample (500 to 2,000 emails) spread evenly across the whole mailbox, from newest to oldest. Bulk senders send so often that the sample finds them.
3. **Count every sender exactly:** one `from:` search per sampled sender returns every email ID from them. Counts, unread counts and the IDs used for deleting are exact. Sizes are estimated from the sample.

Senders the sample missed (usually people who emailed once or twice) are summed into an "Everything else" line. For an 89,000-email mailbox with a 1,000-email sample, the whole scan takes about 5 minutes.

Emails are sorted into buckets with ordered rules (`src/classify.js`): Promotions, Social, Newsletters, Notifications, Receipts, Other. Starred emails are always kept and never suggested for deletion. A sender is only filed under **Protected** when every one of their emails is starred.

### Speed and rate limits

The Gmail client (`src/gmail.js`) budgets 90% of the quota and adapts: if Gmail says "slow down", it cuts its speed by 30% and gradually speeds back up once things are calm. Rate limits never end a scan. If you stop a scan or something fails, everything found so far stays on screen.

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
src/gmail.js         Gmail API calls, adaptive rate limiter, retries
src/scan.js          Smart scan: count, sample, count each sender
src/parse.js         Raw Gmail message -> plain object
src/classify.js      Rule-based buckets
src/group.js         Group by sender, merge sample + searches, rank, totals
app/                 The app page (HTML, CSS, JS)
test/                Unit tests (node --test)
```

## Contributing

Issues and pull requests are welcome. Please keep the core promises: no servers that touch email data, no selling or sharing data, and nothing permanently deleted without a clear confirmation.

## License

[MIT](LICENSE)
