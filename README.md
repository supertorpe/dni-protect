# DNI Protect

A mobile-first web app for obfuscating photos of a Spanish DNI before you
share them. Take or import a photo of the card, adjust the detected
rectangle, cover the data that should not be visible, add a watermark
stating the intended use — and export a copy that is safe to send.

Everything is processed on your own device. No photo ever leaves it.

## Why

A full-resolution photo of a DNI exposes far more than the recipient
needs: support numbers, issue and expiry dates, the CAN number, the
signature, and a clear, reusable image of the holder. DNI Protect turns
such a photo into a purpose-limited copy:

- **Black and white by default** — clearly a copy, harder to pass off
  as the original (toggleable per side).
- **Opaque redaction bars** over the values that should stay private,
  not reversible blurs.
- **A watermark** stating what the copy is for (for example, *"For
  hotel reservation X only — not valid for other purposes"*), so the
  recipient knows the limits of use.

## How it works

The app walks you through four steps:

1. **Capture** — Point the camera at the card (it auto-captures when the
   card fits the guide, or tap the shutter yourself) or import a photo
   from your gallery.
2. **Detect** — The card's corners are detected automatically; drag the
   handles to fix them if needed, then confirm.
3. **Obfuscate** — The card is straightened and default redaction bars
   are placed over the sensitive values. OCR refines those bars to the
   actual printed values. Move, resize, add or delete bars as needed,
   toggle black-and-white, and set the watermark.
4. **Export** — Download each side as PNG, or both sides as a single
   PDF (the PDF needs both sides), and share the result.

You can process the front only, or add the back as well. Going back a
step keeps your rectangle and edits, so you can revisit and refine
without starting over.

### What gets covered

By default, only the values — never the field labels:

- **Front:** the *EMISIÓN* (issue date), *VALIDEZ* (expiry date), and
  *NUM SOPORTE* (support number) values.
- **Back:** the *EQUIPO* number, which is printed vertically along the
  left edge.

OCR detects these fields on-device and tightens the bars to the real
ink, so the defaults only need to be approximate. If OCR cannot read a
field, the hand-measured default bar stays in place. You can always
move, resize or remove any bar by hand.

The back watermark starts as a copy of the front watermark; edit it
directly if the two sides should say different things.

## Privacy

- Photos are captured, cropped, detected, OCR-processed, redacted and
  exported entirely in your browser — using WebAssembly models that run
  locally in web workers. There is no server upload and no account.
- The first time you use detection or OCR, the app downloads its
  models once (from the CDNs listed in the security headers); after
  that they are cached for offline use.
- The app is an installable PWA, so it can be added to your home screen
  and used offline after the first load.
- Settings (language, black-and-white default) are stored only in the
  browser's local storage.

## Languages

The interface is available in Spanish, Catalan, Galician and Basque.
It follows your device language on first launch and can be switched
from the top bar.

## Development

Requires Node.js 22 or newer and [pnpm](https://pnpm.io/).

```sh
pnpm install
pnpm dev        # development server
pnpm build      # production build into dist/
pnpm preview    # serve the production build locally
pnpm test:run   # run the test suite once
pnpm test       # test suite in watch mode
```

To deploy, the production build is published to Cloudflare Pages:

```sh
pnpm cf:deploy
```

## Tech stack

- **SolidJS + TypeScript + Vite + Tailwind CSS** — mobile-first PWA
  (`vite-plugin-pwa`, installable, prompt-to-update).
- **scanic** — ML card-corner detection (ONNX Runtime Web) with a
  classical fallback, run in a web worker.
- **PaddleOCR (paddleocr-js)** — on-device text recognition in a web
  worker, including a 90°-rotated pass for the back's vertical text.
- **pdf-lib** — combining both sides into a single PDF.
- Deployed as a static site on Cloudflare Pages, with a strict
  Content-Security-Policy (`public/_headers`).

## Project layout

```text
src/
  features/   home, wizard (capture / detect / obfuscate / export), editor
  models/     editor & wizard state, defaults, i18n locales
  services/   detection, OCR, perspective warp
  workers/    detection and OCR web workers
  components/ shared UI (icons, layout, PWA prompts)
```

## Notes

- Designed for the current Spanish DNI (ID-1 format, 85.6 × 54 mm).
  The card must fit inside the on-screen guide to be detected and
  clipped correctly.
- Camera access requires a secure context (HTTPS, or localhost) and
  permission from the browser.
