---
title: EmailDump privacy policy
permalink: /privacy/
---

# EmailDump privacy policy

**Effective date:** December 18, 2026

EmailDump is a free, open-source Chrome extension that helps you clear out bulk email in Gmail. This policy explains what information EmailDump uses, why, where it goes, and how you stay in control.

**The short version:** EmailDump runs entirely in your browser. It has no servers, so the developer never receives your emails or any information about you. It reads only email headers, never email contents. Nothing is sold or shared.

## What EmailDump accesses, and why

When you sign in with Google and approve access, EmailDump uses the Gmail API (`gmail.googleapis.com`) to:

- **Search your mailbox** to count your emails and find which ones are unread, starred, in your inbox, or in Gmail's categories (Promotions, Social, Updates, Forums). Searches return only email IDs.
- **Read the headers of a sample of your emails:** the From, Subject and Date lines, the List-Unsubscribe and List-Unsubscribe-Post lines (a sender's unsubscribe options), Gmail's labels and each email's size. This is used to find your senders, sort them into groups and show you their unsubscribe options. **EmailDump never reads the body of an email or its attachments.**
- **Move emails to Trash, and restore them,** only for senders you select and only after you confirm. Restoring also puts emails back in your inbox if they were there before.

EmailDump asks Google for one permission, `gmail.modify`, because moving emails to and from Trash requires it. It does not ask for, and cannot use, permission to permanently delete email, and it never empties your Trash.

## Where your information goes

- **Your emails and their headers stay in your browser.** The results of a scan exist only in the EmailDump tab while it's open, and are gone when you close it.
- **The developer receives nothing.** EmailDump has no servers, no analytics, no tracking, no ads and no accounts.
- **Your Google sign-in** is handled by Chrome's built-in sign-in system. EmailDump uses the access token only to talk to the Gmail API.
- **When you choose to unsubscribe:**
  - For senders that support one-click unsubscribe, EmailDump sends that sender's own unsubscribe request to the web address the sender included in their email. The request contains only the standard text `List-Unsubscribe=One-Click`. No cookies, no referrer and no other information are sent.
  - For other senders, EmailDump opens the sender's unsubscribe page in a new tab, or opens a pre-filled draft in Gmail that you can choose to send. What happens on the sender's page is governed by the sender's own policies.

  This only happens for senders you select, after you confirm.

## What EmailDump stores on your computer

EmailDump saves two small things in your browser's extension storage, on your computer only:

- whether you've already seen the welcome screen, and
- the list of senders you've unsubscribed from (their email address, the date, and how you unsubscribed), so the table can show "Unsubscribed" next to them.

Nothing else is saved. This information never leaves your computer.

## Sharing and selling

EmailDump does not sell, rent, share or transfer your information to anyone. It is not used for advertising, for credit or lending decisions, or for any purpose other than cleaning up your mailbox at your request. No person reads your email.

## Google API Services User Data Policy

EmailDump's use and transfer of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

## Your control

- **Undo:** every Trash action can be undone in EmailDump, and Gmail keeps trashed email for 30 days, so you can restore it from Gmail's Trash any time before then.
- **Remove what EmailDump stored:** uninstalling the extension deletes its stored data from your browser.
- **Revoke access:** you can remove EmailDump's access to your Google account at any time at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

## Security

All communication with Gmail and with senders' unsubscribe addresses uses encrypted HTTPS connections. Only https unsubscribe links are ever used. EmailDump's source code is public, so anyone can check what it does: [github.com/JHCelaya/Email-Dump](https://github.com/JHCelaya/Email-Dump).

## Children

EmailDump is not directed at children under 13 and does not knowingly collect information from them. It does not collect information from anyone.

## Changes to this policy

If EmailDump starts handling information differently, this policy will be updated before the change ships, with a new effective date at the top. The history of every change is public on GitHub.

## Contact

Questions or concerns: [open an issue on GitHub](https://github.com/JHCelaya/Email-Dump/issues).
