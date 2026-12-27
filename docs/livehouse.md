# LiveHouse

`/#livehouse` opens the home in [LiveHouse](https://github.com/bznick98/livehouse) (a private repository). `/#house`, the address of the earlier House page, opens it too.

## What works here

Walk, 2.5D, Pro Edit, history, room sizes and measuring CAD or PDF drawings run in the visitor's browser. Changes stay in that browser and are not shared. Asking in words, reading photos and making Blender pictures are off.

## Privacy

This repository and `public/` are public. The page, LiveHouse's code and the floor plan are one file, encrypted in the browser-readable way described in `lib/livehouse-crypto.mjs` (PBKDF2-SHA-256, 600,000 iterations, AES-256-GCM). Nothing about the home is readable without the password, but anyone can download the file and try passwords on it, so use a long one. The CAD files and site photos are not in it. A visitor's own changes are kept unencrypted in their browser.

## Update

```sh
cd <livehouse>/app && npm ci && npm run build:website
cd <this repository>
npm run livehouse:import -- <livehouse>/app/dist-demo/index.html
```

The import asks for the password without showing it, and stops if it does not open the page that is there now. Add `--new-password` to change it. Then run `npm run check`.
