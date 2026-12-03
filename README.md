# Image to Vector

Convert images (PNG, JPG, WebP, GIF, BMP, AVIF) into vector files — **SVG, PDF, AI and EPS** — right in the browser.
Nothing is uploaded: tracing runs locally in a Web Worker using WebAssembly.

**Live app:** https://anakipp.github.io/images-to-vector/

## Features

- **Color and black & white tracing** with [VTracer](https://github.com/visioncortex/vtracer), compiled to WebAssembly.
- **Presets** for photos, illustrations, logos, line art and pixel art, plus every setting adjustable
  (colors, noise reduction, speck removal, curve style, corners, gradient steps, background removal, …).
- **Saved settings**: your last settings are remembered, and you can save named settings, then export/import them as a
  file to move between browsers.
- **Batch conversion**: drop or paste many images; all of them are converted with the current settings
  (the selected one first) and can be downloaded together as a ZIP in any mix of formats.
- **Live compare view** (drag the divider), zoom (buttons, Ctrl/⌘ + scroll, pinch) and pan.
- **Output size**: same as the image (1 px = 1 pt) or a custom width in mm, cm, in, pt or px.

### About the export formats

| Format | What it is | Opens in |
| --- | --- | --- |
| `.svg` | Plain SVG paths | Browsers, Figma, Illustrator, Affinity, Inkscape, Cricut, … |
| `.pdf` | Single-page vector PDF (filled paths, no images) | Everything |
| `.ai`  | **PDF-compatible Illustrator file** — the same structure Illustrator itself has used since CS, tagged as an Illustrator document | Illustrator, Affinity Designer/Publisher, Inkscape, CorelDRAW |
| `.eps` | EPSF-3.0, PostScript Level 2, plain 7-bit text | Illustrator, Affinity, Inkscape, CorelDRAW, print workflows |

No open tool writes Illustrator's private native data, so `.ai` files open through the PDF-compatible part:
every shape is an editable path, but there are no Illustrator-specific layers or settings.

## Development

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest); PDF/AI/EPS render checks need Ghostscript (`gs`)
npm run build      # static site in dist/
npm run test:e2e   # after `npm run build`: drives the app in Chromium (Playwright), downloads and validates every format
```

The production build uses relative paths, so `dist/` can be hosted on any static host or sub-path
(GitHub Pages, Netlify, Vercel, an S3 bucket, a plain folder). `E2E_BASE=/images-to-vector/ npm run test:e2e`
checks the build served under a sub-path, as on GitHub Pages.

### Deployment (GitHub Pages)

`.github/workflows/deploy-pages.yml` runs the unit tests, builds the site and publishes `dist/` to GitHub Pages on every
push to `main` (or manually from the Actions tab). One-time setup: in the repository's
**Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**.

### Tracing engine (`tracer-wasm/`)

`src/wasm/tracer.wasm` is committed, so Rust is only needed to change the engine:

```bash
rustup target add wasm32-unknown-unknown
npm run build:wasm
```

`tracer-wasm/` is a small Rust crate exposing VTracer through plain WebAssembly exports (no wasm-bindgen). It uses a
patched copy of `visioncortex` (`tracer-wasm/vendor/visioncortex`, see `PATCHES.md`) that fixes a quadratic slowdown in
colour clustering: output is byte-for-byte identical, and large photos trace about 10× faster
(a 1600×1080 photo: ~40 s → ~3 s).

## Project layout

```
src/
  App.tsx                 state, batch queue, drag & drop / paste
  components/             settings, preview, file queue, export panel
  workers/trace.worker.ts decode → pre-process → trace, off the main thread
  lib/
    tracer.ts             wasm wrapper and result decoding
    preprocess.ts         noise reduction, color reduction, background removal, B&W threshold
    settings.ts           presets and saved settings
    export/               SVG, PDF/AI and EPS writers, ZIP
tracer-wasm/              Rust → WebAssembly tracer
tests/                    unit tests
scripts/e2e.mjs           end-to-end test
```

## Credits

- [VTracer](https://github.com/visioncortex/vtracer) and [visioncortex](https://github.com/visioncortex/visioncortex) — MIT / Apache-2.0
- [fflate](https://github.com/101arrowz/fflate) — MIT
