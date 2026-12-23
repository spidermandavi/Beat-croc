# Third-party software notices

Beat Croc uses the following third-party software in the browser.

## Fairy-Stockfish NNUE WebAssembly

- Engine: Fairy-Stockfish NNUE WebAssembly, package version `1.1.12`.
- The JavaScript loader and pthread worker are vendored as `stockfish.js` and `stockfish.worker.js` from the 1.1.12 distribution. The loader's WebAssembly shared-memory maximum is capped at 512 MiB for better compatibility with memory-limited browsers; the change is documented at https://github.com/mercyk24/co-luyen-tap/blob/main/engine/README.md.
- The WebAssembly binary is fetched from the pinned jsDelivr package URL at runtime.
- Contributor attributions: [AUTHORS-Fairy-Stockfish.txt](./AUTHORS-Fairy-Stockfish.txt).
- Upstream engine: https://github.com/fairy-stockfish/Fairy-Stockfish
- WebAssembly packaging/source: https://github.com/fairy-stockfish/fairy-stockfish.wasm/tree/nnue
- License: GNU GPL version 3. See [COPYING-GPL-3.0.txt](./COPYING-GPL-3.0.txt).

The engine is configured with the `racingkings` UCI variant. Beat Croc runs the UCI engine locally in the user's browser. It uses classical evaluation until the official Racing Kings NNUE network is uploaded through the interface; it does not claim NNUE is enabled before that step.

## chessops

- Package: `chessops`
- Version: `0.15.1`
- Loaded from esm.sh at runtime.
- Source: https://github.com/niklasf/chessops
- License: GNU GPL version 3 (see the upstream repository's license).

## coi-serviceworker

- Version: `0.1.7`
- Source: https://github.com/gzuidhof/coi-serviceworker
- License: MIT. See [LICENSES/coi-serviceworker-MIT.txt](./LICENSES/coi-serviceworker-MIT.txt).

The service worker adds cross-origin isolation response headers on GitHub Pages so browsers that support it can use the engine's threaded WebAssembly build.

## Runtime dependencies

The website serves the engine JavaScript loader and pthread worker from this repository, downloads the pinned WebAssembly binary from jsDelivr, and imports chessops modules from esm.sh. The CDN services must be reachable for engine loading and PGN parsing.

## Racing Kings NNUE network

- Official network: `racingkings-636b95f085e3.nnue` (47,721,376 bytes).
- Download: https://drive.google.com/u/0/uc?export=download&id=1Tiq8FqSu7eiekE2iaWQzSdJPg-mhvLzJ
- Official Fairy-Stockfish NNUE network list: https://fairy-stockfish.github.io/nnue/
- Network license: CC0, as documented by Lichess' NNUE credits: https://github.com/lichess-org/lila/blob/master/public/lifat/README.md.

The file is intentionally downloaded by the user and uploaded through the site instead of relying on a cross-origin download request. Beat Croc checks the expected filename and exact byte size, installs it in the engine's virtual file system, sets `EvalFile` and enables `Use NNUE`.
