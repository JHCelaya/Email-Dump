"""Takes the Chrome Web Store screenshots (1280x800) from the real app,
running against a fake Gmail filled with fictional senders.

    pip install playwright && python -m playwright install chromium
    python3 store/make_screenshots.py

Writes store/screenshots/1-welcome.png ... 5-undo.png. No real account,
names or emails are used: every sender is invented and uses the reserved
.example domain.
"""
import asyncio
import json
import os
import random
from urllib.parse import parse_qs, urlparse

from playwright.async_api import async_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'store', 'screenshots')
random.seed(2026)

# name, address, kind, emails, unsubscribe method
SENDERS = [
    ('Harbor & Pine Home', 'deals@harborpine.example', 'promo', 3412, 'one-click'),
    ('Northwind Outlet', 'offers@northwind.example', 'promo', 2980, 'one-click'),
    ('Pixel Market', 'hello@pixelmarket.example', 'promo', 2104, 'one-click'),
    ('The Weekend Reader', 'newsletter@weekendreader.example', 'news', 1850, 'one-click'),
    ('Social Circle', 'notify@socialcircle.example', 'social', 1640, None),
    ('Gridline News', 'daily@gridline.example', 'news', 1402, 'link'),
    ('Travelnest Offers', 'trips@travelnest.example', 'promo', 1377, 'link'),
    ('CloudNotes', 'no-reply@cloudnotes.example', 'notif', 1220, 'email'),
    ('Budget Bites Recipes', 'recipes@budgetbites.example', 'promo', 1190, 'one-click'),
    ('FitTrack Weekly', 'weekly@fittrack.example', 'news', 960, 'email'),
    ('Parcel Tracker', 'notifications@parceltracker.example', 'notif', 870, 'link'),
    ('Corner Pharmacy', 'orders@cornerpharmacy.example', 'receipt', 410, None),
    ('Riverside Garden Club', 'club@riversidegarden.example', 'news', 300, 'link'),
    ('Linda Morales', 'linda.morales@mail.example', 'personal', 120, None),
    ('Jim Carter', 'jim.carter@mail.example', 'personal', 64, None),
]
LONG_TAIL = 2600  # emails from ~300 small senders the sample mostly misses

mail = []
for name, addr, kind, count, method in SENDERS:
    for _ in range(count):
        mail.append({'name': name, 'addr': addr, 'kind': kind, 'method': method})
for i in range(LONG_TAIL):
    k = i % 300
    mail.append({'name': f'Shop {k}', 'addr': f'news{k}@smallshop{k}.example', 'kind': 'promo', 'method': None})
random.shuffle(mail)
for i, m in enumerate(mail):
    m['id'] = f'{i:06x}'
    personal = m['kind'] == 'personal'
    m['unread'] = random.random() < (0.2 if personal else 0.88)
    m['starred'] = personal and random.random() < 0.25
    m['inbox'] = True
    m['trash'] = False
    m['size'] = random.randint(9000, 30000) if personal else random.randint(35000, 140000)
BY_ID = {m['id']: m for m in mail}
CATEGORY = {'promo': 'promotions', 'social': 'social', 'notif': 'updates', 'news': 'updates', 'receipt': 'updates'}


def matches(m, q):
    if m['trash']:
        return False
    if not q:
        return True
    if q == 'is:unread':
        return m['unread']
    if q == 'is:starred':
        return m['starred']
    if q == 'in:inbox':
        return m['inbox']
    if q.startswith('category:'):
        return CATEGORY.get(m['kind']) == q.split(':', 1)[1]
    if q.startswith('from:'):
        return m['addr'] == q[5:]
    return False


def headers(m):
    domain = m['addr'].split('@')[1]
    subject = {'receipt': 'Your order receipt', 'personal': 'Sunday dinner?'}.get(m['kind'], 'This week only')
    hs = [
        {'name': 'From', 'value': f"{m['name']} <{m['addr']}>"},
        {'name': 'Subject', 'value': subject},
        {'name': 'Date', 'value': 'Mon, 14 Dec 2026 09:00:00 +0000'},
    ]
    if m['method'] == 'one-click':
        hs += [
            {'name': 'List-Unsubscribe', 'value': f'<https://{domain}/unsubscribe/one-click>'},
            {'name': 'List-Unsubscribe-Post', 'value': 'List-Unsubscribe=One-Click'},
        ]
    elif m['method'] == 'link':
        hs.append({'name': 'List-Unsubscribe', 'value': f'<https://{domain}/unsubscribe>'})
    elif m['method'] == 'email':
        hs.append({'name': 'List-Unsubscribe', 'value': f'<mailto:unsubscribe@{domain}>'})
    return hs


def labels(m):
    out = []
    if m['unread']:
        out.append('UNREAD')
    if m['starred']:
        out.append('STARRED')
    if m['inbox']:
        out.append('INBOX')
    if m['kind'] == 'promo':
        out.append('CATEGORY_PROMOTIONS')
    if m['kind'] == 'social':
        out.append('CATEGORY_SOCIAL')
    return out


STUB = """
(() => {
  const mem = {};
  window.chrome = {
    identity: {
      getAuthToken: async () => ({ token: 'demo', grantedScopes: ['https://www.googleapis.com/auth/gmail.modify'] }),
      removeCachedAuthToken: async () => {},
    },
    storage: { local: { get: async (k) => ({ [k]: mem[k] }), set: async (o) => Object.assign(mem, o) } },
  };
  window.open = () => null;
})();
"""


async def gmail(route):
    req = route.request
    u = urlparse(req.url)
    path = u.path
    if path.endswith('/batchModify'):
        body = json.loads(req.post_data)
        for i in body['ids']:
            m = BY_ID[i]
            if 'TRASH' in body.get('removeLabelIds', []):
                m['trash'] = False
            if 'INBOX' in body.get('addLabelIds', []):
                m['inbox'] = True
            if 'TRASH' in body.get('addLabelIds', []):
                m['trash'], m['inbox'] = True, False
        return await route.fulfill(status=204, body='')
    if path.endswith('/messages'):
        qs = parse_qs(u.query)
        q = qs.get('q', [''])[0]
        start = int(qs.get('pageToken', ['0'])[0])
        size = int(qs['maxResults'][0])
        hits = [m['id'] for m in mail if matches(m, q)]
        body = {'messages': [{'id': x} for x in hits[start:start + size]]}
        if start + size < len(hits):
            body['nextPageToken'] = str(start + size)
        return await route.fulfill(json=body)
    m = BY_ID[path.rsplit('/', 1)[1]]
    await route.fulfill(json={'id': m['id'], 'labelIds': labels(m), 'sizeEstimate': m['size'], 'payload': {'headers': headers(m)}})


async def main():
    os.makedirs(OUT, exist_ok=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={'width': 1280, 'height': 800}, device_scale_factor=1)
        await page.add_init_script(STUB)
        await page.route('https://gmail.googleapis.com/**', gmail)
        await page.route('https://*.example/**', lambda r: r.fulfill(status=200, body='ok'))
        await page.route('http://app.local/**', lambda r: r.fulfill(path=os.path.join(ROOT, urlparse(r.request.url).path.lstrip('/'))))
        await page.goto('http://app.local/app/app.html')
        shot = lambda name: page.screenshot(path=os.path.join(OUT, name))

        # 1. Welcome
        await page.wait_for_selector('#welcome[open]')
        await shot('1-welcome.png')
        await page.click('#welcome-go')

        # Scan (a smaller sample than the default, labelled as usual, to keep this quick)
        await page.evaluate("const s=document.getElementById('sample'); s.add(new Option('1,000 emails (about 4 min)','400',true,true)); s.options[1].remove();")
        await page.click('#scan')
        await page.wait_for_function("document.getElementById('status').textContent.startsWith('Done')", timeout=600000)

        # 2. Results
        await page.evaluate("window.scrollTo(0, document.getElementById('overview').offsetTop - 24)")
        await shot('2-results.png')

        # Select the big bulk senders
        rows = page.locator('#sender-rows tr')
        for i in range(6):
            await rows.nth(i).locator('input').check()

        # 4. Unsubscribe (taken before trashing, saved as #4)
        await page.click('#unsubscribe')
        await page.wait_for_selector('#unsub[open]')
        await page.click('#unsub-go')
        await page.wait_for_function("document.getElementById('unsub-go').textContent === 'Done'")
        await shot('4-unsubscribe.png')
        await page.click('#unsub-go')

        # 3. Move to Trash confirmation
        await page.click('#trash')
        await page.wait_for_selector('#confirm[open]')
        await shot('3-trash-confirm.png')
        if await page.is_visible('#confirm-big'):
            await page.check('#confirm-big-check')
        await page.click('#confirm-go')
        await page.wait_for_selector('#done:not([hidden])')

        # 5. Done, with Undo
        await page.wait_for_timeout(800)
        await page.evaluate("window.scrollTo(0, document.getElementById('done').offsetTop - 140)")
        await shot('5-undo.png')
        await browser.close()
    for f in sorted(os.listdir(OUT)):
        print('wrote', os.path.join('store', 'screenshots', f))


asyncio.run(main())
