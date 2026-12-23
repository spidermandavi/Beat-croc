# Third-party software notices

Beat Croc uses the following third-party software in the browser.

## Fairy-Stockfish NNUE WebAssembly

- Package: `fairy-stockfish-nnue.wasm`
- Version: `1.1.12`
- Loaded from jsDelivr at runtime; the compiled engine is not duplicated in this repository.
- Upstream engine: https://github.com/fairy-stockfish/Fairy-Stockfish
- WebAssembly packaging/source: https://github.com/fairy-stockfish/fairy-stockfish.wasm/tree/nnue
- License: GNU GPL version 3. See [COPYING-GPL-3.0.txt](./COPYING-GPL-3.0.txt).

The engine is configured with the `racingkings` UCI variant. Beat Croc sends the UCI commands and analyzes positions locally in the user's browser.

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

The website downloads the engine JavaScript loader and WebAssembly binary from jsDelivr and imports chessops modules from esm.sh. Those services must be reachable for engine loading and PGN parsing.
