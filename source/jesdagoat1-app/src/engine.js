import { Chess } from 'chess.js';
import { hangsToPawn, selectJesDaGoatMove, stalematePenalty, styleBonus } from './playstyle.js';

// Keep search settings and the UCI protocol boundary out of the React component.
export const MULTI_PV = 5;
export const WIDE_MULTI_PV = 8;
export const MAX_SEARCH_MS = 30000;

// Elo labels are estimates supplied for the tiers, not empirically calibrated ratings.
// Depth and node limits are caps: the first reached ends the search.
export const TIERS = [
  { id: 1, name: 'Current', label: '~300–400', depth: 1, nodes: 7500, temperature: 240 },
  { id: 2, name: 'Club', label: '~850', depth: 5, nodes: 50000, temperature: 120 },
  { id: 3, name: 'Tactician', label: '~1350', depth: 8, nodes: 100000, temperature: 70 },
  { id: 4, name: 'Expert', label: '~1850', depth: 12, nodes: 150000, temperature: 35 },
  { id: 5, name: 'Master', label: '~2350', depth: 16, nodes: 1000000, temperature: 15 },
  { id: 6, name: 'GM', label: '~2850', depth: 20, nodes: 2000000, temperature: null },
  { id: 7, name: 'Apex', label: '~3200+', depth: 24, nodes: 5000000, temperature: null },
];

export function multiPvForTier(tier) {
  // Tiers 1-4 use a wider candidate window, but MultiPV is not exhaustive;
  // legal moves outside the returned top lines can still be omitted.
  return tier.id <= 4 ? WIDE_MULTI_PV : MULTI_PV;
}

function scoreToCp(score) {
  if (score.type === 'mate') {
    if (score.value === 0) return 0;
    return score.value > 0
      ? 100000 - score.value * 10
      : -100000 - score.value * 10;
  }
  return score.value;
}

/** Parse a Stockfish `info` line into its MultiPV rank, score, bound, and PV. */
export function parseInfo(line) {
  const depth = Number(line.match(/(?:^|\s)depth (\d+)/)?.[1]);
  const multiPV = Number(line.match(/(?:^|\s)multipv (\d+)/)?.[1] || 1);
  const score = line.match(/(?:^|\s)score (cp|mate) (-?\d+)/);
  const pv = line.match(/(?:^|\s)pv (.+)$/)?.[1]?.trim().split(/\s+/) || [];
  if (!Number.isInteger(depth) || !score || !pv.length) return null;
  const tokens = new Set(line.trim().split(/\s+/));
  const bound = tokens.has('lowerbound') ? 'lower'
    : tokens.has('upperbound') ? 'upper' : null;
  return {
    depth,
    multiPV,
    bound,
    cp: scoreToCp({ type: score[1], value: Number(score[2]) }),
    mate: score[1] === 'mate' ? Number(score[2]) : null,
    pv,
  };
}

/** Replay SAN history through chess.js; never reconstruct a position by hand. */
export function cloneWithHistory(history = []) {
  const clone = new Chess();
  for (const san of history) clone.move(san);
  return clone;
}

/** Convert chess.js verbose history into Stockfish UCI move tokens. */
export function historyToUci(historyMoves = []) {
  return historyMoves.map((move) => move.from + move.to + (move.promotion || ''));
}

/** Clear the active search's timeout and stop-watchdog handles. */
export function clearJobTimers(job) {
  if (job.timer) window.clearTimeout(job.timer);
  if (job.watchdog) window.clearTimeout(job.watchdog);
}

/** Score legal UCI candidates and apply the existing style/tier selection rules. */
export function chooseFromCandidates(position, lines, activeTier, history, bestmove) {
  const current = cloneWithHistory(history);
  if (current.fen() !== position) throw new Error('Position history no longer matches');
  const legal = current.moves({ verbose: true });
  const byUci = new Map(legal.map((move) => [`${move.from}${move.to}${move.promotion || ''}`, move]));
  const seen = new Set();
  const candidates = [];
  for (const line of lines) {
    const uci = line.pv?.[0];
    if (!uci || line.bound || seen.has(uci) || !byUci.has(uci)) continue;
    seen.add(uci);
    const move = byUci.get(uci);
    const style = styleBonus(Chess, current, move, line.cp);
    const after = cloneWithHistory(history);
    after.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
    candidates.push({
      ...move,
      engineCp: line.cp,
      styleTotal: style.total,
      styleParts: style.parts,
      stalematePenalty: stalematePenalty(Chess, current, move),
      hangsToPawn: hangsToPawn(after, move),
    });
  }

  // If the worker stopped before completing a common-depth MultiPV set, use its
  // legal bestmove rather than mixing partial candidates or inventing a score.
  if (!candidates.length && bestmove && bestmove !== '0000') {
    const move = byUci.get(bestmove);
    if (move) {
      const style = styleBonus(Chess, current, move);
      const after = cloneWithHistory(history);
      after.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
      candidates.push({
        ...move,
        engineCp: null,
        styleTotal: style.total,
        styleParts: style.parts,
        stalematePenalty: stalematePenalty(Chess, current, move),
        hangsToPawn: hangsToPawn(after, move),
      });
    }
  }
  if (!candidates.length) throw new Error('No legal engine candidates');
  let chosen = candidates.length === 1 && candidates[0].engineCp === null
    ? candidates[0]
    : selectJesDaGoatMove(candidates, activeTier);
  // If all scored candidates stalemate a bare king, prefer an unscored legal
  // alternative rather than defeating the guardrail. If every legal move is a
  // stalemate, accept the forced draw instead of leaving the game stuck.
  if (!chosen || chosen.stalematePenalty) {
    const move = legal.find((candidate) => !stalematePenalty(Chess, current, candidate));
    if (move) {
      const style = styleBonus(Chess, current, move);
      chosen = { ...move, engineCp: null, styleTotal: style.total, styleParts: style.parts, stalematePenalty: 0 };
    } else {
      chosen = candidates[0];
    }
  }
  return {
    chosen,
    explanation: {
      cp: chosen.engineCp,
      styleTotal: chosen.styleTotal,
      parts: chosen.styleParts,
      candidates: candidates.length,
    },
  };
}

/** Return only a full, same-depth legal MultiPV set, preferring the newest depth. */
export function latestCompleteLines(job, position) {
  const replayed = cloneWithHistory(job.history);
  if (replayed.fen() !== position) return [];
  const required = Math.min(multiPvForTier(job.tier), replayed.moves().length);
  const legalUci = new Set(replayed.moves({ verbose: true }).map((move) => `${move.from}${move.to}${move.promotion || ''}`));
  if (!required) return [];
  const depths = [...job.depths.keys()].sort((a, b) => b - a);
  for (const depth of depths) {
    const entries = job.depths.get(depth);
    const complete = [];
    const seenMoves = new Set();
    for (let rank = 1; rank <= required; rank += 1) {
      const info = entries.get(rank);
      const uci = info?.pv?.[0];
      if (!info || info.bound || !legalUci.has(uci) || seenMoves.has(uci)) break;
      seenMoves.add(uci);
      complete.push(info);
    }
    if (complete.length === required) return complete;
  }
  return [];
}

// --- Draw offers, idle analysis, displayed lines, and premoves ---

export const DRAW_ACCEPT_MAX_BOT_CP = 50;
export const IDLE_ANALYSIS = Object.freeze({ depth: 10, nodes: 60000, multiPV: 3 });

/** Accept a draw offer only when the bot is not better than +50 cp and has no forced mate. */
export function botAcceptsDraw(topLine, botColor, sideToMove) {
  if (!topLine || !Number.isFinite(topLine.cp)) return false;
  if (topLine.mate != null && topLine.mate !== 0) {
    const mateForBot = (topLine.mate > 0) === (sideToMove === botColor);
    if (mateForBot) return false;
    return true;
  }
  const botCp = sideToMove === botColor ? topLine.cp : -topLine.cp;
  return botCp <= DRAW_ACCEPT_MAX_BOT_CP;
}

/** Pure gate used by the idle-analysis effect and unit tests. */
export function canStartIdleAnalysis({ ready, error, thinking, gameOver, manualEnded, turn, playerSide, hasWorker, hasSearch }) {
  return Boolean(ready && !error && !thinking && !gameOver && !manualEnded
    && turn === playerSide && hasWorker && !hasSearch);
}

function uciToMove(chess, uci) {
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(String(uci || ''));
  if (!match) return null;
  const [, from, to, promotion] = match;
  return chess.moves({ square: from, verbose: true })
    .find((move) => move.to === to && (promotion ? move.promotion === promotion : !move.promotion)) || null;
}

/**
 * Convert raw MultiPV lines (in the position where the side to move is about
 * to move) into display rows with SAN via chess.js. Stops each PV at the
 * first illegal UCI token. Returns [] if the position no longer matches.
 */
export function buildDisplayLines(positionFen, rawLines) {
  const base = new Chess(positionFen);
  const rows = [];
  for (const line of rawLines || []) {
    const first = uciToMove(base, line.pv?.[0]);
    if (!first) continue;
    const clone = new Chess(positionFen);
    const sans = [];
    for (const uci of line.pv) {
      const move = uciToMove(clone, uci);
      if (!move) break;
      const played = clone.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
      if (!played) break;
      sans.push(played.san);
    }
    if (!sans.length) continue;
    rows.push({
      rank: line.multiPV ?? rows.length + 1,
      firstUci: line.pv[0],
      firstSan: sans[0],
      cp: line.cp,
      mate: line.mate ?? null,
      depth: line.depth ?? null,
      sans,
    });
  }
  return rows;
}

/**
 * Find the best (deepest complete) displayable MultiPV set already collected
 * in a search job, without requiring the full tier MultiPV window.
 */
export function displayLinesFromJob(job, positionFen) {
  if (!job || job.position !== positionFen) return [];
  const replayed = cloneWithHistory(job.history);
  if (replayed.fen() !== positionFen) return [];
  const legalUci = new Set(replayed.moves({ verbose: true }).map((move) => `${move.from}${move.to}${move.promotion || ''}`));
  const depths = [...job.depths.keys()].sort((a, b) => b - a);
  for (const depth of depths) {
    const entries = job.depths.get(depth);
    const ranks = [...entries.keys()].sort((a, b) => a - b);
    if (!ranks.length || ranks[0] !== 1) continue;
    const complete = [];
    const seen = new Set();
    for (const rank of ranks) {
      const info = entries.get(rank);
      const uci = info?.pv?.[0];
      if (!info || info.bound || !legalUci.has(uci) || seen.has(uci)) break;
      seen.add(uci);
      complete.push(info);
    }
    if (complete.length) return buildDisplayLines(positionFen, complete);
  }
  return [];
}

/** Is this queued premove (from/to, queen default promotion) legal right now for the player? */
export function isPremoveLegal(game, premove, playerSide) {
  if (!premove || game.isGameOver() || game.turn() !== playerSide) return false;
  const candidates = game.moves({ square: premove.from, verbose: true }).filter((move) => move.to === premove.to);
  if (!candidates.length) return false;
  if (candidates.some((move) => move.promotion)) {
    return candidates.some((move) => move.promotion === 'q');
  }
  return true;
}

/** Apply a queued premove through chess.js if still legal; returns the played move or null. */
export function applyPremove(game, premove, playerSide) {
  if (!isPremoveLegal(game, premove, playerSide)) return null;
  const candidates = game.moves({ square: premove.from, verbose: true }).filter((move) => move.to === premove.to);
  const needsPromotion = candidates.some((move) => move.promotion);
  try {
    return game.move({
      from: premove.from,
      to: premove.to,
      ...(needsPromotion ? { promotion: 'q' } : {}),
    }) || null;
  } catch {
    return null;
  }
}
