# JesDaGoat1

A browser chess bot with seven selectable tiers. Play White or Black; drag pieces or tap a piece and then a highlighted square.

## How it works

- **chess.js** handles the rules, legal moves, checks, draws and game endings.
- **react-chessboard** renders the interactive board.
- **Stockfish 19 lite-single WASM** runs locally in a browser Web Worker. Tiers 1–4 request **MultiPV 8**; tiers 5–7 request **MultiPV 5**. A MultiPV window is a bounded set of engine lines, not an exhaustive list of legal moves; fewer lines are used when fewer legal moves exist.
- Defined opening-book moves are selected by their book weights and played directly, before an engine search; the book is unchanged by tier selection. Outside the book, Tier 1 has a 25% selection branch for the engine-ranked 3rd–6th candidate when that range is available. The remaining 75% branch selects from the engine-ranked top two. Within either bucket, style-weighted softmax determines the move. Ranking ties retain Stockfish candidate order; with fewer than three eligible candidates, the 3rd–6th bucket is empty and selection falls back to the available top candidate(s). This is a selection rule, not a strength guarantee. Tiers 2–5 choose from engine candidates using style bonuses and a tier-specific softmax temperature. Tiers 6–7 choose the highest style bonus within 25 centipawns of Stockfish’s best candidate.
- The shared style heuristics approximate the requested opening, anti-pin, castling, queen-trade, flank, endgame king, rook, passed-pawn and zwischenzug preferences. Some use proxies for concepts such as a stable center or a zwischenzug, rather than changing Stockfish's internal evaluation.
- The eight supplied winning games informed small refinements for flank pushes, castling and open-file rook moves; this sample does not establish a player's full style or rating. A non-capturing queen offer only receives a queen-trade bonus when the opponent's queen can take it and a legal recapture is available.
- The app filters candidate moves that would stalemate a king-only opponent. If no safe scored move is available, it searches other legal moves for a safe alternative; if every legal move leads to stalemate, it accepts the forced draw.

## Tiers

Each search stops when the first listed depth or node cap is reached, or after 30 seconds. Its actual completed depth depends on the position and device. Elo labels are user-specified targets and are **not measured ratings**. Apex uses Stockfish lite, not unlimited full-strength Stockfish.

| Tier | Target label | Depth cap | Node cap | Selection |
|---|---|---:|---:|---|
| 1 Current | ~300–400 | 2 | 25,000 | 25% engine ranks 3–6; otherwise ranks 1–2, style-weighted softmax (240 cp) |
| 2 Club | ~850 | 5 | 50,000 | Softmax 120 cp |
| 3 Tactician | ~1350 | 8 | 100,000 | Softmax 70 cp |
| 4 Expert | ~1850 | 12 | 150,000 | Softmax 35 cp |
| 5 Master | ~2350 | 16 | 1,000,000 | Softmax 15 cp |
| 6 GM | ~2850 | 20 | 2,000,000 | Best style within 25 cp |
| 7 Apex | ~3200+ | 24 | 5,000,000 | Best style within 25 cp |

## In-game controls

- **Play Random** starts a new game with a randomly assigned side; **Play White** and **Play Black** remain available.
- **Undo Move** is enabled only when no engine search is running. It removes the latest player turn and the bot reply that followed it, if present.
- **Flip Board** changes the board view without changing the side you play. **Mute sounds** toggles short synthesized move, capture, check, and checkmate cues; sound playback uses browser Web Audio only.
- The scrollable SAN history includes **Copy PGN**, captured pieces, and current material advantage. The board, tier cards, and essential controls are kept within the viewport at common mobile and desktop sizes; details and move lists scroll internally.

## Run

```sh
npm ci
npm run build
npm run preview
npm test
npm run test:csp
npm run test:browser
```

The app does not send game positions to a backend. The static preview does not provide sign-in or access control; anyone with its URL may open it. Its availability depends on the current computer session.

## Production response headers

`public/_headers` is copied unchanged to `dist/_headers` by Vite for static hosts that support the `_headers` convention (for example, Netlify-style and Cloudflare Pages-style deployments). The Vite production preview is configured separately in `vite.config.js` and emits the same headers. Hosts that do not process `_headers` must be configured to send equivalent response headers themselves; verify the deployed response with `curl -I` because host/CDN settings can override project files.

The enforced CSP is `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`. Script execution is restricted to same-origin scripts plus WebAssembly compilation; the only `unsafe-inline` allowance is for styles used by the current board UI. The response also sends `X-Frame-Options: DENY` and `X-Content-Type-Options: nosniff`.

`npm run test:csp` checks the production response/static-host policy and exercises the board, audio, clipboard, check display, and a real off-book Stockfish Worker/WASM reply under the enforced policy.

For GitHub Pages, `index.html` also carries a CSP meta policy with the applicable directives above, but without `frame-ancestors`. Meta CSP cannot implement `frame-ancestors` or response headers such as `X-Frame-Options`, and it cannot guarantee a CSP on the Worker response. GitHub Pages does not process `_headers`; that file is inert there. These limits are not equivalent to the production HTTP-header policy described above. The Cloudflare/static-host `_headers` file and Vite preview response-header configuration remain unchanged.

## Licenses

Stockfish.js is GPL-3.0 (see `STOCKFISH-GPL-3.0.txt`; exact v19.0.2 source: https://github.com/nmrugg/stockfish.js/tree/v19.0.2). chess.js is BSD-2-Clause (`CHESS-JS-LICENSE.txt`). react-chessboard is MIT. Additional runtime dependency license notices are summarized in `THIRD-PARTY-NOTICES.md`.
