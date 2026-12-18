# Chrome Web Store listing: text to paste

Everything the developer dashboard asks for, tab by tab. Copy each block into the matching field. If the dashboard's wording differs a little from the labels here, go by meaning: the dashboard changes from time to time.

Keep this file in step with the extension and with the [privacy policy](../docs/privacy.md). Google can remove an extension whose listing or privacy answers don't match what it actually does.

---

## Package tab

Upload `dist/emaildump-<version>.zip` from `npm run package`. Raise `"version"` in `manifest.json` before each new upload.

---

## Store listing tab

**Name** comes from `manifest.json`: `EmailDump`

**Summary** comes from the manifest `description` (125 of 132 characters allowed):

```
Clear out thousands of emails in minutes. Scan, group, trash and unsubscribe in Gmail. Your emails never leave your computer.
```

**Description:**

```
EmailDump finds the senders filling up your Gmail and lets you clean them out in a few clicks.

HOW IT WORKS
1. Scan. EmailDump counts your mailbox and finds who sends you the most, sorted into groups like Promotions, Social, Newsletters and Notifications.
2. Choose. Tick the senders you don't want. Everything else stays as it is.
3. Clean up. Move their emails to Gmail's Trash, and unsubscribe so they stop coming.

WHAT YOU GET
• A list of your senders, ranked by how many emails they've sent you, how much space they use, or how many you never opened.
• Move thousands of emails to Trash at once, with a clear confirmation first and an Undo button after.
• Unsubscribe from many senders at once. Senders that support one-click unsubscribe are handled automatically; for others, EmailDump opens their unsubscribe page or a ready-to-send Gmail draft.

YOUR PRIVACY AND SAFETY
• Your emails never leave your computer. EmailDump runs entirely in your browser and has no servers.
• It reads only email headers (sender, subject, date), never what your emails say.
• Nothing is uploaded, sold or shared. No ads, no tracking, no accounts.
• Nothing is deleted for good. Emails go to Gmail's Trash, where you can restore them for 30 days.
• Starred emails are never touched.
• Nothing happens without your OK: every cleanup and unsubscribe asks you to confirm first.
• Open source: anyone can read the code at github.com/JHCelaya/Email-Dump

EmailDump is free and is not affiliated with Google.
```

**Category:** Productivity → **Communication** (if that doesn't fit the dashboard's options, use **Tools**).

**Language:** English

**Store icon:** `icons/icon-128.png`

**Screenshots** (1280×800): the files in `store/screenshots/`, in number order.

**Small promo tile** (440×280): optional for an unlisted item. Skip it unless the dashboard insists.

**Official URL / Homepage URL:** `https://jhcelaya.github.io/Email-Dump/`

**Support URL:** `https://github.com/JHCelaya/Email-Dump/issues`

---

## Privacy practices tab

**Single purpose description:**

```
EmailDump helps people clear out bulk email in their own Gmail account: it groups their emails by sender so they can move unwanted senders' emails to Trash and unsubscribe from them.
```

**Permission justifications:**

`identity`

```
Used to sign in with the user's Google account through Chrome's identity API, so EmailDump can access the user's own Gmail through the Gmail API. Requests the gmail.modify scope only.
```

`storage`

```
Stores two small things on the user's own computer: whether the welcome screen has been shown, and the list of senders the user has unsubscribed from, so the table can mark them. Nothing stored is sent anywhere.
```

Host permission `https://gmail.googleapis.com/*`

```
EmailDump talks only to the Gmail API: to search the user's mailbox for email IDs, read the headers of a sample of emails (From, Subject, Date, List-Unsubscribe), and move the senders' emails the user selects to and from Trash after the user confirms. It never reads email bodies.
```

**Are you using remote code?** No, I am not using remote code.

(All of EmailDump's JavaScript ships inside the package. It loads no scripts from the internet.)

**Data usage: what EmailDump handles.** Google asks for this even when data never leaves the user's device. Tick:

| Tick | Why |
| --- | --- |
| **Personally identifiable information** | Email headers include senders' names and email addresses. |
| **Personal communications** | It reads email headers and moves emails to Trash. |
| **Authentication information** | It uses the user's Google sign-in token (held by Chrome) to call the Gmail API. |

Leave the others unticked (health, financial and payment, location, web history, user activity, website content): EmailDump doesn't touch them.

**Certifications:** tick all three. They are true for EmailDump:

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** `https://jhcelaya.github.io/Email-Dump/privacy/`

(Turn on GitHub Pages first; see the README. Open the link to check it loads before you submit.)

---

## Test instructions tab

Reviewers have to sign in to Gmail to try EmailDump. While the Google project is in **Testing** mode, Google only lets accounts on the test-user list sign in, so a reviewer's own account would get "access denied".

Before submitting:

1. Create a separate Gmail account just for reviewers. **Never give out your personal account.**
2. Fill it with some bulk mail: subscribe it to a few newsletters and shops, and send it a few emails, so there's something to scan and clean.
3. In Google Cloud, add that address under **Audience → Test users**.
4. Paste the following, with the real address and password filled in:

```
EmailDump needs a Gmail account to test. Please use this test account, which is on our OAuth test-user list:

Email: <test account address>
Password: <test account password>

Steps:
1. Click the EmailDump icon in the toolbar. EmailDump opens in a new tab and shows a welcome screen; click "Get started".
2. Click "Scan my mailbox" and sign in with the account above. Google shows "Google hasn't verified this app" because our OAuth consent screen is still in testing; click Continue and allow access.
3. When the scan finishes, tick one or more senders.
4. Click "Unsubscribe" to see the unsubscribe options, or "Move to Trash" to see the confirmation, then confirm. Click "Undo" in the green banner to restore the emails.

EmailDump only reads email headers and moves emails to and from Trash. It has no servers and sends no data anywhere except the Gmail API and, when the user confirms an unsubscribe, the sender's own one-click unsubscribe address.
```

If Google asks for a sign-in code when reviewers log in, they may get stuck. Turning off 2-Step Verification on the reviewer account avoids that. It's a throwaway account, so that's acceptable there, but never do it on a real one.

---

## Distribution tab

- **Payments:** Free
- **Visibility:** **Unlisted** for the beta (switch to Public after Google verification)
- **Regions:** All regions

Then **Submit for review**.

---

## After approval

1. Copy the item's store link from the dashboard. That's the one link testers need.
2. Add each tester's Gmail address under **Audience → Test users** in Google Cloud (up to 100).
3. Send them the link and the tester guide.
