# GLB Swap (Chrome extension)

Replaces a specific GLB loaded by a WebGL/three.js model viewer with a GLB you
pick from your disk — **no local CORS server and no userscript needed.**

## How it works

| Concern | Handled by |
|---------|------------|
| Serving the local file (normally a CORS dev server) | The picked file is read in-browser. The `fetch` hook returns it as a synthesized `Response` (no network request → no CORS). The `XHR` hook points at a local `blob:` URL (same origin). |
| Intercepting the model request (normally a userscript) | A `MAIN`-world content script installs the `fetch`/`XHR` hooks at `document_start`. |

Your selected file is saved in IndexedDB (per page origin), so it persists
across reloads.

## Install (load unpacked)

1. Open `chrome://extensions`.
2. Toggle **Developer mode** (top-right) on.
3. Click **Load unpacked** and select this `glb-swap-extension` folder.
4. Open a page that the extension matches (see `manifest.json` → `matches`).

Requires Chrome 111+ (for content-script `world: "MAIN"`).

## Use

1. A small **GLB Swap** panel appears bottom-right.
2. **Detected GLBs** lists the `.glb` files the page actually loaded — no
   guessing. Known target filenames are pinned to the top and shown on their
   own; the rest of the detected files stay hidden behind a `▸` caret. Click the
   pinned entry to make it the swap target **and** reveal the other detected
   GLBs (click again to collapse). The hooks see these live, so just loading /
   interacting with the scene fills the list. You can also type a substring in
   **Replace request containing** or use the presets.
3. Click **Choose GLB…** and pick your file.
4. Click **Reload** to re-trigger the model load and apply the swap.
   (The page caches the original model, so a reload is needed after picking.)

**Clear** forgets the saved file. The chosen file stays saved until you clear it.

## Configuration

- **Which site it runs on:** edit `matches` in `manifest.json`.
- **Which file gets replaced:** set it in the panel (the **Detected GLBs** list,
  the substring field, or the presets near the top of `content.js`).
- **Console logging** is on by default (prefix `[GLB-Swap]`). Set `DEBUG = false`
  at the top of `content.js` to silence it.
