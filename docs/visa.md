# Visa: US visa status log

`/#visa` keeps a daily log of a nonimmigrant visa case from [CEAC](https://ceac.state.gov/CEACStatTracker/Status.aspx?App=NIV). It is not in the menu.

The visitor saves the interview post, DS-160 number, passport number and surname. They look the case up on CEAC in their own browser and type its CAPTCHA. The result comes back in one of two ways:

- **Bookmark.** On the CEAC form it fills in the saved details. On the result it returns to `/#visa/result/<text>`, and the page records the result and clears the address. It never fills in the CAPTCHA or submits the form.
- **Paste.** The visitor copies the result page's text into the box. This works on phones.

A result is recorded only when its application number matches the saved one. Repeated checks extend the latest entry; a new status or CEAC update date adds one. The daily reminder is a recurring `.ics` calendar event.

## Why there is no scheduled server check

CEAC requires a CAPTCHA, and its Cloudflare protection answered a plain server request with a 403 block page on 26 December 2026. A cron job or Vercel function would have to get around both.

## Privacy

Details and history live in `localStorage` under `zbao-visa-v1`. There is no API route, and the result travels in the URL hash, which browsers don't send to servers. The bookmark contains the details as plain text, so the page warns about synced bookmarks.

## If CEAC changes its page

Update `parseResult` and the element names in `helper`, both in `lib/visa.mjs`. The names were taken from open source CEAC checkers, not from the live page. `helper` is turned into text, so it can't use anything defined outside itself.

Tests: `tests/visa.test.mjs` and `tests/browser/visa.spec.ts`, which uses a stand-in for CEAC.
