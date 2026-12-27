# qr.coobyk.com

A tiny, browser-only QR code generator. **[qr.coobyk.com](https://qr.coobyk.com)**

Paste a link or some text, tweak the size, quiet zone, and colors, then copy the QR as a PNG image or SVG markup. Everything
runs client-side — no accounts, no uploads, no tracking.

## Features

- Text or URL input with live preview
- Copy the QR as a PNG image or as SVG markup (128–1024 px)
- One collapsed "Advanced options" section for everything else:
  - Adjustable quiet zone (0–8 modules) and error correction level (L/M/Q/H)
  - Foreground/background colors, monochrome presets, transparent background
  - Module shapes (squares, connected rounded blobs, dots) and an optional diagonal gradient fill
  - Centered logo upload (PNG/JPEG/WebP/SVG), themed to the QR ink color or kept as-is;
    error correction is raised to H automatically
- Low-contrast warning and friendly errors for oversized payloads
- Shareable `?text=` deep links
- Monochrome pixel UI matching [coobyk.com](https://coobyk.com), fully responsive
- Strict CSP, no third-party requests at runtime

## Stack

Plain HTML + CSS + TypeScript, bundled by [Bun](https://bun.sh). QR encoding is done by
[`qrcode-generator`](https://github.com/kazuhikoarase/qrcode-generator) (MIT); SVG and canvas rendering are
implemented in [`src/qr.ts`](src/qr.ts). Fonts (Geist, Geist Mono, Geist Pixel — all SIL OFL) are self-hosted.

## Development

```bash
bun install
bun run dev        # build + serve dist/ on http://localhost:4173 with rebuild-on-change
bun run build      # → dist/
bun run preview    # serve dist/ without watching
bun test           # unit tests (matrix, SVG, contrast, real jsQR decode round-trips)
bun run smoke      # build + headless Chromium end-to-end check (clipboard copy, mobile, decode PNG)
bun run check      # typecheck + tests + build
```

The smoke check uses Playwright's Chromium. If the browser is not installed, run `bunx playwright install
chromium` or point `CHROMIUM_PATH` at a Chrome/Chromium binary.

## Deploy

Every push to `main` is built and deployed to **Cloudflare Pages** (project `qr`) by
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml). It needs two repository secrets:

- `CLOUDFLARE_API_TOKEN` — an API token with **Account → Cloudflare Pages → Edit** (create one at
  <https://dash.cloudflare.com/profile/api-tokens>)
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account id that owns the `qr` Pages project

To deploy by hand:

```bash
bun run build
bunx wrangler pages deploy dist --project-name=qr --branch=main
```

`public/_headers` sets security headers and long-lived caching for hashed assets and fonts.

### Custom domain

`qr.coobyk.com` is a custom domain on the `qr` Pages project. The project's pages.dev subdomain is
`qr-bzt.pages.dev` (`qr.pages.dev` is owned by another Cloudflare account), and the DNS record is a proxied CNAME
from `qr.coobyk.com` to `qr-bzt.pages.dev` in the `coobyk.com` zone (Pages custom domains added through the API do
not create the DNS record themselves).

`scripts/setup-cloudflare.ts` does the one-time setup — creates the Pages project, the CNAME, and the custom
domain attachment:

```bash
CLOUDFLARE_API_TOKEN=... bun run setup:cloudflare            # add --dry-run to preview
```

The token needs **Account → Cloudflare Pages: Edit**, **Zone → DNS: Edit** and **Zone → Zone: Read** for the
`coobyk.com` zone. Then store the same token and the account id as repository secrets:

```bash
gh secret set CLOUDFLARE_API_TOKEN --repo Coobyk/qr
gh secret set CLOUDFLARE_ACCOUNT_ID --repo Coobyk/qr
```

## Project layout

```
index.html              page markup
src/app.ts              DOM wiring, state, clipboard copy
src/qr.ts               QR encoding, SVG + canvas rendering, color helpers
src/styles.css          monochrome pixel theme
public/                 favicon, fonts, robots.txt, Cloudflare _headers
scripts/                build, dev server, static server, smoke check
tests/qr.test.ts        unit tests
.github/workflows/      Cloudflare Pages deploy
```

## License

The application code is released under the [MIT License](LICENSE).
