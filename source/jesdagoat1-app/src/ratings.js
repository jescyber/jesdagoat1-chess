export const RATING_STORAGE_KEY = 'jesdagoat1.rating-profile.v1';
export const STARTING_RATING = 400;
export const MATCH_LOG_LIMIT = 12;
export const TIER_TARGETS = Object.freeze({
  1: 350,
  2: 850,
  3: 1350,
  4: 1850,
  5: 2350,
  6: 2850,
  7: 3200,
});

const RANKS = Object.freeze([
  { name: 'Newcomer', min: 0 },
  { name: 'Learner', min: 600 },
  { name: 'Club Player', min: 800 },
  { name: 'Competitor', min: 1000 },
  { name: 'Challenger', min: 1200 },
  { name: 'Expert', min: 1500 },
  { name: 'Master', min: 1800 },
  { name: 'Elite', min: 2200 },
  { name: 'Grandmaster', min: 2600 },
  { name: 'Legend', min: 3000 },
]);

const isRating = (value) => Number.isInteger(value) && value >= -10000 && value <= 10000;
const isCount = (value) => Number.isInteger(value) && value >= 0 && value <= 1000000;

export function createInitialProfile(tierIds = Object.keys(TIER_TARGETS).map(Number)) {
  const byTier = {};
  for (const tierId of tierIds) byTier[tierId] = { wins: 0, losses: 0, draws: 0 };
  return { version: 1, rating: STARTING_RATING, peak: STARTING_RATING, byTier, matches: [] };
}

function isValidProfile(value, tierIds) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1) return false;
  if (!isRating(value.rating) || !isRating(value.peak) || value.peak < value.rating) return false;
  if (!value.byTier || typeof value.byTier !== 'object' || Array.isArray(value.byTier)) return false;
  if (!Array.isArray(value.matches) || value.matches.length > MATCH_LOG_LIMIT) return false;
  for (const tierId of tierIds) {
    const counts = value.byTier[tierId];
    if (!counts || !isCount(counts.wins) || !isCount(counts.losses) || !isCount(counts.draws)) return false;
  }
  return value.matches.every((match) => match && typeof match === 'object'
    && Number.isInteger(match.tierId) && tierIds.includes(match.tierId)
    && ['win', 'loss', 'draw'].includes(match.result)
    && Number.isInteger(match.change) && match.change >= -32 && match.change <= 32
    && isRating(match.rating) && isRating(match.opponentTarget)
    && typeof match.playedAt === 'string');
}

export function readRatingProfile(storage, tierIds = Object.keys(TIER_TARGETS).map(Number)) {
  try {
    const localStorage = storage ?? globalThis.localStorage;
    if (!localStorage) throw new Error('Browser storage is unavailable.');
    const raw = localStorage.getItem(RATING_STORAGE_KEY);
    if (raw === null) return { profile: createInitialProfile(tierIds), warning: '' };
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        profile: createInitialProfile(tierIds),
        warning: 'Saved rating data could not be read. A fresh local profile has started; the old data will be replaced after your next completed game.',
      };
    }
    if (!isValidProfile(parsed, tierIds)) {
      return {
        profile: createInitialProfile(tierIds),
        warning: 'Saved rating data could not be read. A fresh local profile has started; the old data will be replaced after your next completed game.',
      };
    }
    return { profile: parsed, warning: '' };
  } catch {
    return {
      profile: createInitialProfile(tierIds),
      warning: 'Browser storage is unavailable. Ratings work for this session but will not persist after you leave.',
    };
  }
}

export function saveRatingProfile(profile, storage) {
  try {
    const localStorage = storage ?? globalThis.localStorage;
    if (!localStorage) throw new Error('Browser storage is unavailable.');
    localStorage.setItem(RATING_STORAGE_KEY, JSON.stringify(profile));
    return { ok: true, warning: '' };
  } catch {
    return {
      ok: false,
      warning: 'Browser storage is unavailable or full. Your rating is updated for this session, but this result may not persist.',
    };
  }
}

export function getRank(rating) {
  let rank = RANKS[0];
  for (const candidate of RANKS) {
    if (rating < candidate.min) break;
    rank = candidate;
  }
  return rank.name;
}

export function getEloChange(rating, opponentTarget, result) {
  const score = result === 'win' ? 1 : result === 'draw' ? 0.5 : result === 'loss' ? 0 : null;
  if (score === null || !Number.isFinite(rating) || !Number.isFinite(opponentTarget)) {
    throw new TypeError('A valid rating, opponent target, and win/loss/draw result are required.');
  }
  const expected = 1 / (1 + (10 ** ((opponentTarget - rating) / 400)));
  return Math.round(32 * (score - expected));
}

export function recordResult(profile, { tierId, result, playedAt = new Date().toISOString() }) {
  const opponentTarget = TIER_TARGETS[tierId];
  if (!opponentTarget || !profile.byTier[tierId]) throw new RangeError('Unknown bot tier.');
  if (!['win', 'loss', 'draw'].includes(result)) throw new TypeError('Unknown match result.');
  const change = getEloChange(profile.rating, opponentTarget, result);
  const rating = profile.rating + change;
  const counts = profile.byTier[tierId];
  const nextCounts = {
    ...counts,
    wins: counts.wins + (result === 'win' ? 1 : 0),
    losses: counts.losses + (result === 'loss' ? 1 : 0),
    draws: counts.draws + (result === 'draw' ? 1 : 0),
  };
  const match = { tierId, result, change, rating, opponentTarget, playedAt };
  return {
    profile: {
      ...profile,
      rating,
      peak: Math.max(profile.peak, rating),
      byTier: { ...profile.byTier, [tierId]: nextCounts },
      matches: [match, ...profile.matches].slice(0, MATCH_LOG_LIMIT),
    },
    match,
  };
}

/** Guard scoring by a stable game key so re-renders or repeated terminal callbacks cannot duplicate a result. */
export function recordGameOnce(scoredGames, gameKey, profile, result, tierId, playedAt) {
  if (scoredGames.has(gameKey)) return { scored: false, profile, match: null };
  scoredGames.add(gameKey);
  const recorded = recordResult(profile, { tierId, result, playedAt });
  return { scored: true, ...recorded };
}

/** Classify only chess.js terminal positions; never infer a result from status text or move count. */
export function getPlayerResult(game, playerSide) {
  if (!game.isGameOver()) return null;
  if (game.isCheckmate()) {
    const winner = game.turn() === 'w' ? 'b' : 'w';
    return winner === playerSide ? 'win' : 'loss';
  }
  if (game.isDraw()) return 'draw';
  return null;
}
