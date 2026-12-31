export const PGN_ARCHIVE_STORAGE_KEY = 'jesdagoat1.finished-pgns.v1';

/** Create the empty archive shape persisted in localStorage. */
export function createEmptyPgnArchive() {
  return { version: 1, games: [] };
}

function isValidArchive(value) {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.version === 1
    && Array.isArray(value.games)
    && value.games.every((game) => typeof game === 'string' && game.trim().length > 0);
}

/**
 * Read the archived finished-game PGNs (plain text, oldest first).
 * Corrupt or unavailable storage yields an empty archive plus a warning,
 * mirroring the rating profile behaviour.
 */
export function readPgnArchive(storage) {
  try {
    const localStorage = storage ?? globalThis.localStorage;
    if (!localStorage) throw new Error('Browser storage is unavailable.');
    const raw = localStorage.getItem(PGN_ARCHIVE_STORAGE_KEY);
    if (raw === null) return { archive: createEmptyPgnArchive(), warning: '' };
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        archive: createEmptyPgnArchive(),
        warning: 'Saved PGNs could not be read. The existing data is preserved; new PGNs are available only for this session.',
      };
    }
    if (!isValidArchive(parsed)) {
      return {
        archive: createEmptyPgnArchive(),
        warning: 'Saved PGNs could not be read. The existing data is preserved; new PGNs are available only for this session.',
      };
    }
    return { archive: { version: 1, games: [...parsed.games] }, warning: '' };
  } catch {
    return {
      archive: createEmptyPgnArchive(),
      warning: 'Browser storage is unavailable. PGNs work for this session but will not persist after you leave.',
    };
  }
}

export function savePgnArchive(archive, storage) {
  try {
    const localStorage = storage ?? globalThis.localStorage;
    if (!localStorage) throw new Error('Browser storage is unavailable.');
    const old = localStorage.getItem(PGN_ARCHIVE_STORAGE_KEY);
    if (old !== null) {
      let parsed;
      try { parsed = JSON.parse(old); } catch { parsed = null; }
      if (!isValidArchive(parsed)) {
        return { ok: false, warning: 'Saved PGNs could not be read. The existing data is preserved; new PGNs are available only for this session.' };
      }
    }
    localStorage.setItem(PGN_ARCHIVE_STORAGE_KEY, JSON.stringify(archive));
    return { ok: true, warning: '' };
  } catch {
    return {
      ok: false,
      warning: 'Browser storage is unavailable or full. Saved PGNs work for this session but may not persist.',
    };
  }
}

/**
 * Append one finished game's verbatim chess.js pgn() text.
 * Callers must only call this once per finished game (the app ties it to the
 * same scored-once guard as the rating), so identical games played twice are
 * still archived twice.
 */
export function appendFinishedGamePgn(archive, pgnText) {
  if (typeof pgnText !== 'string' || pgnText.trim().length === 0) {
    throw new TypeError('A finished-game PGN string is required.');
  }
  return { version: 1, games: [...archive.games, pgnText] };
}

/** Join archived PGNs oldest first, separated by a blank line. Empty archive joins to ''. */
export function joinArchivedPgns(archiveOrGames) {
  const games = Array.isArray(archiveOrGames) ? archiveOrGames : archiveOrGames?.games;
  if (!Array.isArray(games)) throw new TypeError('An archive or game list is required.');
  return games.join('\n\n');
}
