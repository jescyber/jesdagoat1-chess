/**
 * JesDaGoat1 candidate-move scoring.
 *
 * All move legality, check detection and game endings are delegated to chess.js.
 * Section 2 style terms are heuristic bonuses (not a custom engine); where a
 * concept cannot be represented exactly from one position, the proxy is noted.
 */

export const VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
export const STALEMATE_PENALTY_CP = -9999;
export const QUEEN_TRADE_MODIFIER = Object.freeze({
  directCapture: 140,
  checkCapture: 180,
  protectedOffer: 110,
  losingInversion: -60,
  equalOrAheadCp: -50,
  losingCp: -200,
});

const files = 'abcdefgh';
const fileOf = (square) => files.indexOf(square[0]);
const rankOf = (square) => Number(square[1]);
const squareAt = (file, rank) => files[file] + rank;
const onBoard = (file, rank) => file >= 0 && file < 8 && rank >= 1 && rank <= 8;

function cloneAfter(ChessCtor, chess, move) {
  const next = new ChessCtor(chess.fen());
  const played = next.move({
    from: move.from,
    to: move.to,
    ...(move.promotion ? { promotion: move.promotion } : {}),
  });
  return played ? next : null;
}

function materialFor(chess, color) {
  let total = 0;
  for (const row of chess.board()) {
    for (const piece of row) {
      if (piece) total += (piece.color === color ? 1 : -1) * VALUES[piece.type];
    }
  }
  return total;
}

function queensOnBoard(chess) {
  const queens = { w: 0, b: 0 };
  for (const row of chess.board()) {
    for (const piece of row) if (piece?.type === 'q') queens[piece.color] += 1;
  }
  return queens;
}

function isEndgame(chess) {
  const queens = queensOnBoard(chess);
  if (queens.w === 0 && queens.b === 0) return true;
  let nonPawnMaterial = 0;
  for (const row of chess.board()) {
    for (const piece of row) {
      if (piece && piece.type !== 'k' && piece.type !== 'p') nonPawnMaterial += VALUES[piece.type];
    }
  }
  return queens.w + queens.b <= 1 && nonPawnMaterial <= 2000;
}

function squareOf(chess, color, type) {
  for (const row of chess.board()) {
    for (const piece of row) if (piece?.color === color && piece.type === type) return piece.square;
  }
  return null;
}

function pawnAttacks(chess, target, byColor) {
  const targetFile = fileOf(target);
  const sourceRank = byColor === 'w' ? rankOf(target) - 1 : rankOf(target) + 1;
  return [-1, 1].some((delta) => {
    const file = targetFile + delta;
    if (!onBoard(file, sourceRank)) return false;
    const piece = chess.get(squareAt(file, sourceRank));
    return piece?.type === 'p' && piece.color === byColor;
  });
}

function pawnFreeFile(chess, square) {
  const file = fileOf(square);
  for (let rank = 1; rank <= 8; rank += 1) {
    if (chess.get(squareAt(file, rank))?.type === 'p') return false;
  }
  return true;
}

function passedPawn(chess, square, color) {
  const file = fileOf(square);
  const rank = rankOf(square);
  const enemy = color === 'w' ? 'b' : 'w';
  for (let fileDelta = -1; fileDelta <= 1; fileDelta += 1) {
    for (let testRank = 1; testRank <= 8; testRank += 1) {
      if (color === 'w' ? testRank <= rank : testRank >= rank) continue;
      const testFile = file + fileDelta;
      if (!onBoard(testFile, testRank)) continue;
      const piece = chess.get(squareAt(testFile, testRank));
      if (piece?.type === 'p' && piece.color === enemy) return false;
    }
  }
  return true;
}

function centerStable(chess) {
  if (isEndgame(chess)) return true;
  const queens = queensOnBoard(chess);
  if (queens.w === 0 || queens.b === 0) return true;
  const centralPawns = ['d4', 'e4', 'd5', 'e5'].filter((square) => chess.get(square)?.type === 'p').length;
  const fullmove = Number(chess.fen().split(' ')[5] || 1);
  // Proxy for a stable center: central pawns remain, or opening development is over.
  return centralPawns >= 2 || fullmove > 10;
}

function queensideCastleFavoured(chess, color) {
  const queens = queensOnBoard(chess);
  if (queens.w === 0 || queens.b === 0) return true;
  for (let rank = 1; rank <= 8; rank += 1) {
    const piece = chess.get(squareAt(3, rank));
    // Semi-open d-file: the castling side's own pawn is absent. An enemy pawn
    // on the file does not close it for this side.
    if (piece?.type === 'p' && piece.color === color) return false;
  }
  return true;
}

function queenExchangeMove(ChessCtor, chess, after, move) {
  if (move.captured === 'q') return 'capture';
  if (!after || move.piece !== 'q') return false;
  const enemy = move.color === 'w' ? 'b' : 'w';

  // An offer only counts if chess.js finds both the enemy capture and our legal recapture.
  const enemyQueen = squareOf(after, enemy, 'q');
  if (!enemyQueen) return false;
  const queenTakesOffer = after.moves({ square: enemyQueen, verbose: true })
    .filter((reply) => reply.to === move.to && reply.captured === 'q');
  const hasLegalRecapture = queenTakesOffer.some((reply) => {
    const afterCapture = cloneAfter(ChessCtor, after, reply);
    return afterCapture?.moves({ verbose: true })
      .some((recapture) => recapture.to === reply.to && recapture.captured === 'q');
  });
  return hasLegalRecapture ? 'offer' : false;
}

function rookRankCount(chess, color) {
  const rank = color === 'w' ? 7 : 2;
  let count = 0;
  for (const row of chess.board()) {
    for (const piece of row) {
      if (piece?.color === color && piece.type === 'r' && rankOf(piece.square) === rank) count += 1;
    }
  }
  return count;
}

function doubledRooksOnOpenFile(chess, color) {
  const rooksByFile = Array(8).fill(0);
  for (const row of chess.board()) {
    for (const piece of row) {
      if (piece?.color === color && piece.type === 'r') rooksByFile[fileOf(piece.square)] += 1;
    }
  }
  for (let file = 0; file < 8; file += 1) {
    if (rooksByFile[file] < 2) continue;
    let hasPawn = false;
    for (let rank = 1; rank <= 8; rank += 1) {
      if (chess.get(squareAt(file, rank))?.type === 'p') hasPawn = true;
    }
    if (!hasPawn) return true;
  }
  return false;
}

/**
 * Opening preferences are exact SAN histories. This prevents an opening move
 * from matching a superficially similar but different move order.
 */
const OPENING_LINES = [
  { history: [], color: 'w', options: [{ san: 'e4', weight: 100 }] },
  { history: ['e4', 'e5'], color: 'w', options: [{ san: 'Nf3', weight: 70 }, { san: 'Nc3', weight: 15 }, { san: 'Qh5', weight: 15 }] },
  { history: ['e4', 'e5', 'Nf3', 'Nc6'], color: 'w', options: [{ san: 'Bb5', weight: 55 }, { san: 'Nc3', weight: 45 }] },
  { history: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'], color: 'w', options: [{ san: 'Bxc6', weight: 80 }, { san: 'Ba4', weight: 20 }] },
  { history: ['e4', 'e5', 'Qh5', 'g6'], color: 'w', options: [{ san: 'Qxe5+', weight: 100 }] },
  { history: ['e4', 'd5'], color: 'w', options: [{ san: 'Nc3', weight: 40 }, { san: 'd4', weight: 35 }, { san: 'Nf3', weight: 25 }] },
  { history: ['e4', 'e6'], color: 'w', options: [{ san: 'Nc3', weight: 40 }, { san: 'd4', weight: 35 }, { san: 'Nf3', weight: 25 }] },
  { history: ['d4', 'd5'], color: 'w', options: [{ san: 'Nf3', weight: 45 }, { san: 'c4', weight: 35 }, { san: 'Nc3', weight: 20 }] },
  { history: ['e4'], color: 'b', options: [{ san: 'e5', weight: 90 }, { san: 'e6', weight: 10 }] },
  { history: ['e4', 'e5', 'Nf3'], color: 'b', options: [{ san: 'Nf6', weight: 50 }, { san: 'Nc6', weight: 50 }] },
  { history: ['e4', 'e5', 'Qh5'], color: 'b', options: [{ san: 'Nc6', weight: 100 }] },
  { history: ['e4', 'e5', 'Qh5', 'Nc6'], color: 'w', options: [{ san: 'Nf3', weight: 100 }] },
  { history: ['e4', 'e5', 'Qh5', 'Nc6', 'Nf3', 'g6'], color: 'w', options: [{ san: 'Qxe5+', weight: 100 }] },
  { history: ['d4'], color: 'b', options: [{ san: 'd5', weight: 100 }] },
];

function openingLineFor(chess) {
  const history = chess.history();
  // Black's ...g6 remains in the book after any legal White third move that
  // leaves the queen on h5, provided chess.js confirms ...g6 is legal.
  if (chess.turn() === 'b' && history.length === 5 &&
      ['e4', 'e5', 'Qh5', 'Nc6'].every((san, index) => history[index] === san) &&
      chess.get('h5')?.type === 'q' && chess.get('h5')?.color === 'w' &&
      chess.moves().includes('g6')) {
    return { history, color: 'b', options: [{ san: 'g6', weight: 100 }] };
  }
  return OPENING_LINES.find((line) =>
    line.color === chess.turn() &&
    line.history.length === history.length &&
    line.history.every((san, index) => san === history[index]),
  ) || null;
}

function openingBonus(chess, move) {
  const line = openingLineFor(chess);
  const option = line?.options.find((item) => item.san === move.san);
  return option ? Math.round(option.weight * 2.5) : 0;
}

/** Return a weighted, chess.js-legal opening move, or null outside the book. */
export function openingBookMove(chess, random = Math.random) {
  const line = openingLineFor(chess);
  if (!line) return null;
  const legal = chess.moves({ verbose: true });
  const options = line.options
    .map((option) => ({ weight: option.weight, move: legal.find((move) => move.san === option.san) }))
    .filter((option) => option.move);
  if (!options.length) return null;
  let roll = random() * options.reduce((sum, option) => sum + option.weight, 0);
  for (const option of options) {
    if (roll < option.weight) return option.move;
    roll -= option.weight;
  }
  return options[options.length - 1].move;
}

/** Calculate Section 2 style bonuses for one chess.js-legal verbose move. */
export function styleBonus(ChessCtor, chess, move, engineCp = null) {
  const parts = {};
  // Never award style value to a stale, malformed, or illegal candidate.
  const legalMove = move && chess.moves({ verbose: true }).find((candidate) =>
    candidate.from === move.from && candidate.to === move.to &&
    (candidate.promotion || null) === (move.promotion || null),
  );
  if (!legalMove) return { total: 0, parts };
  move = legalMove;
  const color = move.color;
  const enemy = color === 'w' ? 'b' : 'w';
  const after = cloneAfter(ChessCtor, chess, move);

  const book = openingBonus(chess, move);
  if (book) parts.openingBook = book;

  if (color === 'w' && move.from === 'a2' && move.to === 'a3') {
    const bishop = chess.get('b4');
    const knight = chess.get('c3');
    if (bishop?.type === 'b' && bishop.color === 'b' && knight?.type === 'n' && knight.color === 'w') parts.antiPin = 45;
  }
  if (color === 'b' && move.from === 'a7' && move.to === 'a6') {
    const bishop = chess.get('b5');
    const knight = chess.get('c6');
    if (bishop?.type === 'b' && bishop.color === 'w' && knight?.type === 'n' && knight.color === 'b') parts.antiPin = 45;
  }

  if (move.flags?.includes('k')) parts.castling = 25;
  if (move.flags?.includes('q')) parts.castling = queensideCastleFavoured(chess, color) ? 35 : 25;

  const history = chess.history();
  if (color === 'b' && history[0] === 'd4' && history[1] === 'd5') {
    if (move.piece === 'p' && ['e6', 'c6', 'f6', 'b6', 'c5'].includes(move.to)) parts.qgdStructure = 15;
    if (move.piece === 'b' && move.to === 'a6') parts.qgdStructure = 25;
  }

  const queenExchange = queenExchangeMove(ChessCtor, chess, after, move);
  if (queenExchange) {
    const evaluation = Number.isFinite(engineCp) ? engineCp : materialFor(chess, color);
    const promotes = Boolean(move.promotion || move.flags?.includes('p'));
    if (evaluation <= QUEEN_TRADE_MODIFIER.losingCp && !promotes) {
      parts.queenTrade = QUEEN_TRADE_MODIFIER.losingInversion;
    } else if (queenExchange === 'offer') {
      parts.queenTrade = QUEEN_TRADE_MODIFIER.protectedOffer;
    } else if (chess.isCheck()) {
      // A legal queen capture that answers check gets the rescue bonus first;
      // the losing-position inversion above still overrides it when applicable.
      parts.queenTrade = QUEEN_TRADE_MODIFIER.checkCapture;
    } else if (evaluation >= QUEEN_TRADE_MODIFIER.equalOrAheadCp || promotes) {
      parts.queenTrade = QUEEN_TRADE_MODIFIER.directCapture;
    }
  }

  if (move.piece === 'p' && !move.captured && after) {
    const queensidePushes = color === 'w' ? ['a3', 'b4'] : ['a6', 'b5'];
    const kingsidePushes = color === 'w' ? ['g4', 'h4'] : ['g5', 'h5'];
    const supported = pawnAttacks(after, move.to, color);
    const pawnSafe = !pawnAttacks(after, move.to, enemy);
    if (queensidePushes.includes(move.to) && supported && pawnSafe) {
      parts.flank = 15;
    } else if (kingsidePushes.includes(move.to) && centerStable(chess) && pawnSafe) {
      parts.flank = 12;
    } else if ('abgh'.includes(move.to[0]) && pawnSafe) {
      parts.flank = 8;
    }
  }

  if (after && isEndgame(chess)) {
    if (move.piece === 'k') {
      const target = color === 'w' ? { file: 3.5, rank: 4 } : { file: 3.5, rank: 5 };
      const distance = (square) => Math.abs(fileOf(square) - target.file) + Math.abs(rankOf(square) - target.rank);
      if (distance(move.to) < distance(move.from)) parts.kingActivity = 18;
    }
    if (move.piece === 'r') {
      const rank = color === 'w' ? 7 : 2;
      const rooksOnRank = rookRankCount(after, color);
      const doubledOnOpenFile = doubledRooksOnOpenFile(after, color);
      if (rankOf(move.to) === rank) parts.rookDomination = rooksOnRank >= 2 || doubledOnOpenFile ? 75 : 40;
      else if (doubledOnOpenFile) parts.rookDomination = 75;
    }
    if (move.piece === 'p' && passedPawn(after, move.to, color)) {
      const progress = color === 'w' ? rankOf(move.to) - 3 : 6 - rankOf(move.to);
      if (progress > 0) parts.passedPawn = Math.round(progress * 10 * 1.35);
    }
  } else if (move.piece === 'r' && after && rankOf(move.to) === (color === 'w' ? 7 : 2)) {
    parts.rookDomination = 40;
  }

  if (move.piece === 'r' && !move.captured && after && pawnFreeFile(after, move.to) &&
      !pawnAttacks(after, move.to, enemy)) {
    parts.rookOpenFile = 15;
  }

  // Proxy for a zwischenzug: the previous ply was a capture, this move gives
  // check, and it does not immediately recapture on the capture square.
  const previousMove = chess.history({ verbose: true }).at(-1);
  if (previousMove?.captured && after?.isCheck() && move.to !== previousMove.to) parts.zwischenzug = 30;

  return { total: Object.values(parts).reduce((sum, value) => sum + value, 0), parts };
}

export const PART_LABELS = {
  openingBook: 'Opening book',
  antiPin: 'Anti-pin a3/b4',
  castling: 'Castling',
  qgdStructure: 'QGD structure',
  queenTrade: 'Queen trade',
  flank: 'Flank push',
  kingActivity: 'Endgame king',
  rookDomination: 'Rook on 7th/2nd',
  rookOpenFile: 'Rook on open file',
  passedPawn: 'Passed pawn',
  zwischenzug: 'Zwischenzug check',
};

/** Apply the Section 4.2 stalemate guardrail to one legal move. */
export function stalematePenalty(ChessCtor, chess, move) {
  const after = cloneAfter(ChessCtor, chess, move);
  if (!after || after.isCheck() || after.moves().length > 0) return 0;
  const opponent = after.turn();
  for (const row of after.board()) {
    for (const piece of row) if (piece?.color === opponent && piece.type !== 'k') return 0;
  }
  return STALEMATE_PENALTY_CP;
}

/** True if the moved piece can immediately be captured by an enemy pawn. */
export function hangsToPawn(after, move) {
  if (!after || move.piece === 'p' || move.piece === 'k') return false;
  return pawnAttacks(after, move.to, move.color === 'w' ? 'b' : 'w');
}

function softmax(candidates, temperature, random) {
  const scores = candidates.map((candidate) => candidate.engineCp + candidate.styleTotal);
  const best = Math.max(...scores);
  const weights = scores.map((score) => Math.exp((score - best) / temperature));
  let roll = random() * weights.reduce((sum, weight) => sum + weight, 0);
  for (let index = 0; index < candidates.length; index += 1) {
    if (roll < weights[index]) return candidates[index];
    roll -= weights[index];
  }
  return candidates[candidates.length - 1];
}

function tierOneSelection(candidates, temperature, random) {
  const ranked = [...candidates].sort((a, b) => b.engineCp - a.engineCp);
  const tunnelVision = ranked.slice(2, 8);
  const stronger = ranked.slice(0, 2);
  const suboptimalPick = tunnelVision.length > 0 && random() < 0.42;
  return softmax(suboptimalPick ? tunnelVision : stronger, temperature, random);
}

/**
 * Select among Stockfish MultiPV candidates. Tiers 1–5 use softmax; tiers 6–7
 * stay inside the 25 cp engine window and choose the strongest style score.
 * Pass {chess} to preserve exact weighted opening-book branches at any tier.
 */
export function selectJesDaGoatMove(candidates, tier, { random = Math.random, chess = null } = {}) {
  if (!candidates.length) return null;
  let scored = candidates.map((candidate) => ({
    ...candidate,
    totalCp: candidate.engineCp + candidate.styleTotal + candidate.stalematePenalty,
  }));

  // A stalemate is never selected; if the candidate set has no safe alternative,
  // return null rather than violate the hard guardrail.
  scored = scored.filter((candidate) => candidate.stalematePenalty === 0);
  if (!scored.length) return null;

  if (chess) {
    const legalMoves = chess.moves({ verbose: true });
    scored = scored.filter((candidate) => {
      const san = candidate.san ?? candidate.move?.san ?? (typeof candidate.move === 'string' ? candidate.move : null);
      if (san) return legalMoves.some((move) => move.san === san);
      if (candidate.move?.from && candidate.move?.to) {
        return legalMoves.some((move) => move.from === candidate.move.from && move.to === candidate.move.to &&
          (move.promotion || null) === (candidate.move.promotion || null));
      }
      return false;
    });
    if (!scored.length) return null;
    const line = openingLineFor(chess);
    if (line) {
      const legalSans = new Set(chess.moves());
      const bookOptions = line.options
        .filter((option) => legalSans.has(option.san))
        .map((option) => ({
          weight: option.weight,
          candidate: scored.find((candidate) =>
            (candidate.san ?? candidate.move?.san ?? (typeof candidate.move === 'string' ? candidate.move : null)) === option.san,
          ),
        }))
        .filter((option) => option.candidate);
      if (bookOptions.length) {
        let roll = random() * bookOptions.reduce((sum, option) => sum + option.weight, 0);
        for (const option of bookOptions) {
          if (roll < option.weight) return option.candidate;
          roll -= option.weight;
        }
        return bookOptions[bookOptions.length - 1].candidate;
      }
    }
  }

  if (tier.id >= 6) {
    const bestEngineCp = Math.max(...scored.map((candidate) => candidate.engineCp));
    const eligible = scored.filter((candidate) => candidate.engineCp >= bestEngineCp - 25);
    eligible.sort((a, b) => (b.styleTotal + b.stalematePenalty) - (a.styleTotal + a.stalematePenalty) || b.engineCp - a.engineCp);
    return eligible[0];
  }

  if (tier.id === 1) return tierOneSelection(scored, tier.temperature, random);

  const pool = scored.filter((candidate) => !candidate.hangsToPawn);
  const usable = pool.length ? pool : scored;
  return softmax(usable, tier.temperature, random);
}
