# EmailDump

**Clear out thousands of emails in minutes.**

EmailDump is a free, open-source Chrome extension that scans your Gmail inbox, groups thousands of emails by sender and category, and lets you move what you don't want to Trash and unsubscribe from it in a few clicks.

- **Private by design:** everything runs in your browser. Your emails never reach a server, because EmailDump doesn't have one.
- **No AI, no cost:** emails are sorted with simple rules, Gmail's own categories and sender grouping, so the extension can stay free for everyone.
- **Cleanup, not management:** scan, review, delete, done.

## Status

**Phase 2: cleanup MVP.** EmailDump can smart-scan your whole mailbox, sort senders into buckets, and move the senders you pick to Gmail's Trash, with a confirmation step and Undo.

| Phase | Goal | Status |
| --- | --- | --- |
| 1. Prototype | Your inbox, grouped by sender | Done |
| 2. Cleanup MVP | Select and trash safely, with protections | In progress |
| 3. Private beta | Up to 100 testers, submit for Google verification | Planned |
| 4. Public launch | Chrome Web Store | Planned |

## How it works: smart scan

Gmail limits each user to 6,000 "quota units" per minute. Reading one email's headers costs 20 units, so reading every header in a big mailbox would take hours (89,000 emails is about 5 hours). Searching is far cheaper: 5 units returns up to 500 email IDs. EmailDump's smart scan leans on searches:

1. **Count the mailbox:** search for every email, unread, starred and each Gmail category to get totals. No emails are read.
2. **Find senders from a sample:** read the headers of a sample (500 to 2,000 emails) spread evenly across the whole mailbox, from newest to oldest. Bulk senders send so often that the sample finds them.
3. **Count every sender exactly:** one `from:` search per sampled sender returns every email ID from them. Counts, unread counts and the IDs used for deleting are exact. Sizes are estimated from the sample.

Senders the sample missed (usually people who emailed once or twice) are summed into an "Everything else" line. For an 89,000-email mailbox with a 1,000-email sample, the whole scan takes about 5 minutes.

Emails are sorted into buckets with ordered rules (`src/classify.js`): Promotions, Social, Newsletters, Notifications, Receipts, Other. Starred emails are always kept and never suggested for deletion. A sender is only filed under **Protected** when every one of their emails is starred.

## Unsubscribing

Tick senders the same way as for deleting, then click **Unsubscribe** in the bar at the bottom. The **Unsubscribe** column shows what each sender offers, read from the `List-Unsubscribe` header of their newest sampled email:

| Column says | What happens |
| --- | --- |
| **One-click** | EmailDump sends the sender's own one-click unsubscribe request ([RFC 8058](https://www.rfc-editor.org/rfc/rfc8058)), the same kind Gmail's Unsubscribe button uses. |
| **Web page** | A button opens the sender's unsubscribe page in a new tab; you finish there. |
| **By email** | A button opens a pre-filled Gmail draft; you press Send. EmailDump can't send email itself. |
| **—** | The sender offers no unsubscribe option. You can still move their emails to Trash. |

Unsubscribing doesn't remove existing emails; the senders stay selected so you can move their emails to Trash next. EmailDump remembers who you unsubscribed from in your browser only (`chrome.storage.local`).

A one-click request is a POST with exactly the body `List-Unsubscribe=One-Click`, sent to the sender's own https address with no cookies and no referrer. It's the only time EmailDump contacts anyone other than Gmail, and only after you confirm. Unsafe links (anything but https, or malformed email addresses) are ignored.

## Moving emails to Trash

1. Tick senders in the table, or use the header checkbox to tick every sender in the current bucket. A bar at the bottom shows how many emails, from how many senders, and roughly how much space.
2. Click **Move to Trash**. A confirmation explains that emails go to Gmail's **Trash**, not deleted: they can be restored for 30 days, and storage comes back once they leave Trash. Over 10,000 emails, you also tick "I understand".
3. Emails move in batches of 1,000 with one `batchModify` call each (50 quota units per 1,000 emails), so tens of thousands take well under a minute. If Gmail refuses the bulk call, EmailDump falls back to one email at a time, which is much slower.
4. **Undo** puts everything back from Trash, and emails that were in your inbox go back to the inbox. (Gmail removes the Inbox label when mail is trashed, so EmailDump records which emails were in the inbox during the scan.) Undo stays available until your next trash action or a new scan.

Safety rules:

- **Starred emails are never moved**, even when their sender is selected.
- EmailDump only uses the `gmail.modify` permission. It can't permanently delete anything and never empties your Trash.
- Only senders that have been fully counted can be selected, so the counts you confirm are the emails that move.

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
6. `manifest.json` already contains the EmailDump project's client ID, which only works with the maintainer's extension ID. If you're running your own copy (a fork, or a different folder that gives a different extension ID), replace it with your client ID, and don't commit that change back.

> A Chrome extension's OAuth client ID is not a secret: anyone who installs the extension can see it, so it's committed here. Never commit client *secrets*, `.pem` keys or tokens.

If Chrome reports **"bad client id"**, the `client_id` in `manifest.json` doesn't match an OAuth client in your Google Cloud project, or that client was made for a different extension ID.

### Permission for moving emails

Phase 2 asks for `https://www.googleapis.com/auth/gmail.modify` instead of `gmail.readonly`. In the Google Cloud Console, under **Google Auth Platform → Data Access** (older consoles: **OAuth consent screen → Scopes**), add the `gmail.modify` scope. The next time you scan, Google asks you to approve the new permission.

If deleting fails with **"Request had insufficient authentication scopes"**, Chrome is reusing a sign-in token saved before EmailDump needed the new permission. EmailDump now detects this and asks Google again automatically. To clear it by hand, open `chrome://identity-internals`, click **Revoke** on EmailDump's token, and scan again.

### 3. Try it

1. Back on `chrome://extensions`, click the reload icon on EmailDump.
2. Click the EmailDump icon in the toolbar. Pin it from the puzzle-piece menu if you don't see it.
3. Click **Scan my inbox** and approve the Google sign-in. Because the app is in Testing, Google shows an "unverified app" warning. That's expected for your own test project.

### Publish to the Chrome Web Store

1. In `manifest.json`, raise `"version"` (every upload needs a higher number than the last).
2. Run `npm run package`. It builds `dist/emaildump-<version>.zip` with only what the extension needs and **removes the `"key"` line**, which the store doesn't accept.
3. Fill in the listing with the ready-to-paste text in [`store/listing.md`](store/listing.md).
4. Upload the zip in the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole) and submit it for review.

Keep `"key"` in your local `manifest.json`: it makes the copy you load with **Load unpacked** use the same extension ID as the store version, so one OAuth client ID works for both.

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
src/gmail.js         Gmail API calls, adaptive rate limiter, retries, trash/restore
src/scan.js          Smart scan: count, sample, count each sender
src/parse.js         Raw Gmail message -> plain object
src/classify.js      Rule-based buckets
src/group.js         Group by sender, merge sample + searches, rank, totals
src/select.js        Selection totals, updating results after trashing, unsubscribe plan
src/unsubscribe.js   One-click unsubscribe requests and the remembered list
app/                 The app page (HTML, CSS, JS)
test/                Unit tests (node --test)
scripts/package.js   Builds the Chrome Web Store zip (npm run package)
icons/               Placeholder icon (16, 32, 48, 128 px)
scripts/make_icons.py  Redraws the placeholder icon (needs cairocffi)
```

## Website and privacy policy

The `docs/` folder is EmailDump's website, published with GitHub Pages:

- Homepage: https://jhcelaya.github.io/Email-Dump/
- Privacy policy: https://jhcelaya.github.io/Email-Dump/privacy/

To publish it, in the repository on GitHub go to **Settings → Pages**, set **Source** to **Deploy from a branch**, choose **main** and the **/docs** folder, and save. The privacy policy link goes in the Chrome Web Store listing and in Google's OAuth consent screen. Keep it in step with what the code does.

## Contributing

Issues and pull requests are welcome. Please keep the core promises: no servers that touch email data, no selling or sharing data, and nothing permanently deleted without a clear confirmation.

## License

[MIT](LICENSE)
