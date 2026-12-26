# Visa: US visa status log

`/#visa` keeps a daily log of a nonimmigrant visa case from [CEAC](https://ceac.state.gov/CEACStatTracker/Status.aspx?App=NIV).

The visitor saves the interview post, DS-160 number, passport number and surname. They look the case up on CEAC in their own browser and type its CAPTCHA. The result comes back in one of two ways:

- **Bookmark.** On the CEAC form it fills in the saved details. On the result it returns to `/#visa/result/<text>`, and the page records the result and clears the address. It never fills in the CAPTCHA or submits the form.
- **Paste.** The visitor copies the result page's text into the box. This works on phones.

A result is recorded only when its application number matches the saved one. Repeated checks extend the latest entry; a new status or CEAC update date adds one. Once the status is Issued, the page stops asking for daily checks. The daily reminder is a recurring `.ics` calendar event.

## Why there is no scheduled server check

CEAC requires a CAPTCHA, and its Cloudflare protection answered a plain server request with a 403 block page on 26 December 2026. The same day a Vercel function was blocked too. The CAPTCHA and the block are there to stop automated lookups, so the site doesn't attempt them, and the page tells visitors that they do each check themselves.

## Privacy

Case details live only in `localStorage` under `zbao-visa-v1`. The result travels in the URL hash, which browsers don't send to servers. The bookmark contains the details as plain text, so the page warns about synced bookmarks.

## Four-word cloud copy

Saving a new application leads straight to its first lookup. When that status is recorded, the page keeps the history in the cloud without an account and shows the four words that open it. It generates them from the EFF list (about 51 bits). PBKDF2 with 600,000 rounds turns them into a record address and an AES-GCM key in the browser (`lib/visa-cloud.mjs`). The server (`server/visa-store.mjs`, `api/visa.mjs`) stores only ciphertext and never receives the words. The copy holds statuses, dates, CEAC's message and a masked application number, not the passport number or the full application number.

**One record per application.** The browser sends a slow hash of the application and passport numbers, and the server keys it again with its database token (HMAC) before storing it as a marker. A second record for the same application is refused with a 409, and the page asks for the original words without showing anything from the record. The passport number is included so that somebody who only knows an application number can't learn that a record exists or claim it first. A visitor who lost the words can start over with the same details, which deletes the old record. A new database token resets the markers, so a duplicate could then be made.

Deleting the cloud copy also stops the page from making a new one until the visitor asks.

Visitors can't choose their own words, because chosen words are guessable. Lost words can't be recovered. Reads and writes are limited per visitor address, and a record expires a year after its last update.

To turn it on, add Upstash Redis to the project from the Vercel Marketplace, which sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`, then redeploy. Without them the page hides the feature and works locally. For local development put them in `.env.local`.

## If CEAC changes its page

Update `parseResult` and the element names in `helper`, both in `lib/visa.mjs`. The names were taken from open source CEAC checkers, not from the live page. `helper` is turned into text, so it can't use anything defined outside itself.

Tests: `tests/visa.test.mjs`, `tests/visa-cloud.test.mjs` and `tests/browser/visa.spec.ts`, which uses a stand-in for CEAC.
