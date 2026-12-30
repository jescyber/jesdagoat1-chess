# Included application source

The buildable app source is in `jesdagoat1-app/`; its `package.json` and `package-lock.json` pin the build dependencies, including `stockfish` 19.0.2. Its `src/`, `public/`, `scripts/copy-engine.mjs`, and Vite configuration are included. Tests, `node_modules`, secrets, and unrelated files are intentionally omitted from this publication staging bundle.

The pinned upstream Stockfish.js source is https://github.com/nmrugg/stockfish.js/tree/v19.0.2 (commit 6ab3d63f7fe06d609b113f1caff2eac039542843). See the top-level `THIRD-PARTY-NOTICES.md` and `STOCKFISH-GPL-3.0.txt` for attribution and license terms.
