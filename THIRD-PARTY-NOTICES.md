# Third-party notices

This static release contains the Stockfish.js 19.0.2 `lite-single` JavaScript and WebAssembly engine, distributed under GNU GPL version 3.0. The corresponding upstream source release is [nmrugg/stockfish.js v19.0.2](https://github.com/nmrugg/stockfish.js/tree/v19.0.2) (release commit [`6ab3d63f7fe06d609b113f1caff2eac039542843`](https://github.com/nmrugg/stockfish.js/commit/6ab3d63f7fe06d609b113f1caff2eac039542843)); upstream source archives are available from that release. The exact package pin is recorded in `source/jesdagoat1-app/package-lock.json`. The full GPL text is provided as `STOCKFISH-GPL-3.0.txt`.

The release also incorporates `chess.js` 1.4.0 under BSD-2-Clause; its copyright and license notice are provided in `CHESS-JS-LICENSE.txt`.

The bundled JavaScript runtime includes React 19.3.1, React DOM 19.3.1, `scheduler` 0.28.0, `react-chessboard` 5.12.4, `@dnd-kit/core` 6.3.1, `@dnd-kit/modifiers` 9.0.0, `@dnd-kit/utilities` 3.2.2, and `@dnd-kit/accessibility` 3.1.1, each under MIT. `tslib` 2.9.10 is under BSD-2-Clause. The corresponding upstream package license files are included in `THIRD-PARTY-LICENSES/` in the Pages release staging directory.

The application's own source is included under `source/jesdagoat1-app/`. See `PAGES-DEPLOYMENT-NOTE.md` for the distinction between GitHub Pages' CSP meta tag and the production HTTP response-header policy.
