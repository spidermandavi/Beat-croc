# Beat Croc — Racing Kings Study Lab

A browser-based opponent study tool for Racing Kings. It loads rated games from the Lichess export API (or an uploaded PGN file), then analyzes your moves with Fairy-Stockfish.

## Features

- Load the complete rated Racing Kings game archive for a selected opponent.
- Upload a PGN export when the browser blocks direct Lichess API requests.
- Browse games move by move on a board.
- Run Fairy-Stockfish WebAssembly analysis on the current position or your moves across multiple games.
- Group recurring mistakes by position and played move; rank by frequency, then average evaluation loss.
- Choose search depth, game count, phase, and minimum evaluation loss.
- Optional official Racing Kings NNUE upload for stronger variant-specific evaluation.

## Move-sheet import and timed training

- Open `study-importer.html` to upload PNG move sheets. Browser OCR reads the notation; review and correct the text, then export a JSON study pack. Mainline moves outside brackets are the primary line; bracketed move variations are stored as sidelines.
- Upload exported `.json` files to the repository `studies/` folder. `study-trainer.html` discovers JSON files in that folder automatically, or you can load JSON files from your device.
- The trainer filters by the color stored with each line, uses a single timer for the entire line, automatically plays the opponent moves, and selects sidelines less often than mainlines.

## Run locally

The site uses ES modules, WebAssembly, and a service worker. Serve the repository over HTTPS or from localhost; opening `index.html` as a `file://` URL will not work.

For example, with Node.js:

```bash
npx serve .
```

Open the local HTTPS or localhost URL in a modern browser.

## GitHub Pages deployment

1. In repository Settings → Pages, publish from the `main` branch and the root folder.
2. Open the published HTTPS site.
3. On its first visit, the cross-origin isolation service worker registers and reloads the page. Allow the reload.
4. Click **Load rated games**. The first-time engine load downloads the Fairy-Stockfish JavaScript loader and WebAssembly binary from jsDelivr.
5. The engine starts with classical evaluation. For high-quality Racing Kings analysis, use the **Download Racing Kings NNUE** link in the engine panel, then upload the downloaded `racingkings-636b95f085e3.nnue` file (47,721,376 bytes). The site validates the network, installs it into Fairy-Stockfish, and only then labels NNUE as active. The 45.5 MiB file is kept in engine memory only for that browser session, so upload it again after refreshing the page. The official network is reported as +374 Elo over the classical evaluator by Fairy-Stockfish's network list.

The first engine analysis can then run directly in the browser.

The service worker is required because the threaded WebAssembly build needs cross-origin isolation / `SharedArrayBuffer`, while GitHub Pages does not let a repository set custom response headers. Some private-browsing modes or restrictive browser settings may prevent service-worker registration; the engine panel reports this clearly.

## Important usage notes

- The Lichess API request is made in the browser. If direct access fails due to a browser extension, network restriction, or CORS issue, upload a PGN export instead.
- Engine analysis is CPU-intensive. Start with 10–25 games and depth 10–12; higher depths or analyzing the entire archive can take substantially longer.
- Engine results are computed locally and are not uploaded to a server.
- Evaluation loss is estimated from the engine's centipawn scores before and after each move. For recurring patterns, the site groups games that reach the same position and the same played move.

## Third-party software

See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) and the included license files. Fairy-Stockfish is distributed under GPL-3.0. Its WebAssembly distribution is fetched at runtime from npm's jsDelivr mirror; the upstream source is linked in the notices.
