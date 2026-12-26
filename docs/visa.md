# Visa: US visa status log

`/#visa` keeps a daily log of a nonimmigrant visa case from [CEAC](https://ceac.state.gov/CEACStatTracker/Status.aspx?App=NIV).

The visitor saves the interview post, DS-160 number, passport number and surname. **自动查询** then looks the case up through this site's server (below). If CEAC blocks the server, they look it up in their own browser and type its CAPTCHA. That result comes back in one of two ways:

- **Bookmark.** On the CEAC form it fills in the saved details. On the result it returns to `/#visa/result/<text>`, and the page records the result and clears the address. It never fills in the CAPTCHA or submits the form.
- **Paste.** The visitor copies the result page's text into the box. This works on phones.

A result is recorded only when its application number matches the saved one. Repeated checks extend the latest entry; a new status or CEAC update date adds one. Once the status is Issued, the page stops asking for daily checks. The daily reminder is a recurring `.ics` calendar event.

## Automatic lookup

`api/visa-check.mjs` (`server/visa-check.mjs`) opens the CEAC form, reads the CAPTCHA, submits the case and returns its status. It tries up to three CAPTCHAs. The request steps and the CAPTCHA model come from [CEACStatusBot](https://github.com/Andision/CEACStatusBot). The model runs inside the function through `onnxruntime-web`; no CAPTCHA service is involved. `server/captcha/` holds the model with its GPL-3.0 licence.

The visitor starts a lookup with the button, or ticks a box so that the first visit of each day starts one. Nothing runs while the page is closed: that would mean keeping passport numbers on the server.

Each visitor address gets 6 lookups an hour, counted in Upstash Redis when it is set up and per running server otherwise.

**CEAC may refuse the server.** Its Cloudflare protection answered a plain request from a cloud server with a 403 block page on 26 December 2026. The function identifies itself honestly and doesn't try to get around a block. It reports it, stops contacting CEAC for 30 minutes, and the page points to the manual lookup.

## Privacy

Case details are kept only in `localStorage` under `zbao-visa-v1`. An automatic lookup sends them to this site's function, which passes them to CEAC and neither stores nor logs them. With the manual lookup they never reach this site's server: the result travels in the URL hash, which browsers don't send to servers. The bookmark contains the details as plain text, so the page warns about synced bookmarks.

## Four-word cloud copy

Visitors can keep the status history in the cloud without an account. The page generates four random words from the EFF list (about 51 bits). PBKDF2 with 600,000 rounds turns them into a record address and an AES-GCM key in the browser (`lib/visa-cloud.mjs`). The server (`server/visa-store.mjs`, `api/visa.mjs`) stores only ciphertext and never receives the words. The copy holds statuses, dates, CEAC's message and a masked application number, not the passport number or the full application number.

Visitors can't choose their own words, because chosen words are guessable. Lost words can't be recovered. Reads and writes are limited per visitor address, and a record expires a year after its last update.

To turn it on, add Upstash Redis to the project from the Vercel Marketplace, which sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`, then redeploy. Without them the page hides the feature and works locally. For local development put them in `.env.local`.

## If CEAC changes its page

Update `parseResult` and the element names in `helper`, both in `lib/visa.mjs`, and the names in `server/visa-check.mjs`. The names were taken from open source CEAC checkers, not from the live page. `helper` is turned into text, so it can't use anything defined outside itself.

Tests: `tests/visa.test.mjs`, `tests/visa-cloud.test.mjs`, `tests/visa-check.test.mjs` and `tests/browser/visa.spec.ts`, which uses a stand-in for CEAC.
