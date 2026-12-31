// Presentation-oriented helpers shared by the React app and its panels.
export const MATERIAL_VALUES = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 });

/** Format a centipawn score for the move-explanation panel. */
export function formatCp(cp) {
  if (!Number.isFinite(cp)) return '—';
  if (Math.abs(cp) >= 90000) return cp > 0 ? 'mate +' : 'mate −';
  const value = (cp / 100).toFixed(1);
  return cp > 0 ? `+${value}` : value;
}

// Locate the side-to-move king's square for highlighting only. Check and
// checkmate themselves always come from chess.js (isCheck/isCheckmate).
export function kingSquareOf(game) {
  const board = game.board();
  for (let rank = 0; rank < 8; rank += 1) {
    for (let file = 0; file < 8; file += 1) {
      const square = board[rank][file];
      if (square && square.type === 'k' && square.color === game.turn()) {
        return square.square;
      }
    }
  }
  return null;
}

/** Derive user-facing game status and check/mate banners from chess.js state. */
export function getGameStatus(game, { error = '', ready = true, thinking = false, analyzing = false, manualResult = null, playerSide = 'w', tierName = 'Current' } = {}) {
  const inCheck = game.isCheck();
  const isMate = game.isCheckmate();
  if (error) return { status: error, banner: null };
  if (!ready) return { status: 'Loading Stockfish…', banner: null };
  if (manualResult === 'resigned') {
    return { status: 'You resigned — JesDaGoat1 wins', banner: { className: 'mate-banner', text: '🏳 You resigned — JesDaGoat1 wins. Game over.' } };
  }
  if (manualResult === 'draw-agreed') {
    return { status: 'Draw agreed', banner: { className: 'draw-banner', text: '½–½ Draw agreed. Game over.' } };
  }
  if (isMate) {
    const winner = game.turn() === 'w' ? 'Black' : 'White';
    return { status: `Checkmate — ${winner} wins`, banner: { className: 'mate-banner', text: `♚ CHECKMATE — ${winner} wins. Game over.` } };
  }
  if (game.isStalemate()) return { status: 'Draw by stalemate', banner: null };
  if (game.isDraw()) return { status: 'Draw', banner: null };
  if (inCheck && game.turn() !== playerSide) {
    return { status: `Check! JesDaGoat1 (${tierName}) is in check…`, banner: { className: 'check-banner', text: `⚠ CHECK — JesDaGoat1's king is under attack.` } };
  }
  if (inCheck) {
    return { status: 'Check! Your king is in check — your move', banner: { className: 'check-banner', text: '⚠ CHECK — your king is under attack. You must get out of check.' } };
  }
  if (thinking || game.turn() !== playerSide) return { status: `JesDaGoat1 (${tierName}) is thinking…`, banner: null };
  if (analyzing) return { status: 'Your move · analysing lines…', banner: null };
  return { status: 'Your move', banner: null };
}

/** Count the plies that form the player's most recently completed turn. */
export function getUndoPlyCount(history, playerColor) {
  const lastPlayerPly = history.findLastIndex((move) => move.color === playerColor);
  return lastPlayerPly < 0 ? 0 : history.length - lastPlayerPly;
}

/** Undo the latest human turn and any bot reply that followed it. */
export function undoPlayerTurn(game, playerColor) {
  const count = getUndoPlyCount(game.history({ verbose: true }), playerColor);
  for (let index = 0; index < count; index += 1) game.undo();
  return count;
}

/** Derive captured pieces from the legal move history and current material. */
export function getGameSummary(game) {
  const captured = { w: [], b: [] };
  for (const move of game.history({ verbose: true })) {
    if (move.captured) captured[move.color === 'w' ? 'b' : 'w'].push(move.captured);
  }
  const material = { w: 0, b: 0 };
  for (const row of game.board()) {
    for (const piece of row) {
      if (piece) material[piece.color] += MATERIAL_VALUES[piece.type] ?? 0;
    }
  }
  const difference = material.w - material.b;
  return { captured, material, advantage: difference === 0 ? null : { color: difference > 0 ? 'w' : 'b', points: Math.abs(difference) } };
}
