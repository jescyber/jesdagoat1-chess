import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Chessboard } from 'react-chessboard';
import { LinesPanel, MaterialPanel, MoveHistoryPanel } from './GamePanels.jsx';
import { getGameSummary, getGameStatus, getUndoPlyCount, kingSquareOf, formatCp, undoPlayerTurn } from './ui.js';
import { playChessSound } from './sounds.js';
import { PART_LABELS, openingBookMove, styleBonus } from './playstyle.js';
import { getPlayerResult, getRank, readRatingProfile, recordGameOnce, saveRatingProfile } from './ratings.js';
import { appendFinishedGamePgn, joinArchivedPgns, readPgnArchive, savePgnArchive } from './pgn-archive.js';
import {
  IDLE_ANALYSIS,
  MAX_SEARCH_MS,
  MULTI_PV,
  TIERS,
  applyPremove,
  botAcceptsDraw,
  buildDisplayLines,
  canStartIdleAnalysis,
  multiPvForTier,
  chooseFromCandidates,
  clearJobTimers,
  cloneWithHistory,
  displayLinesFromJob,
  historyToUci,
  isPremoveLegal,
  latestCompleteLines,
  parseInfo,
} from './engine.js';

const pieceNames = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' };
const TAGS = ['Aggressive', 'Queen-Trader', 'Endgame Grinder'];

export default function App() {
  const gameRef = useRef(new Chess());
  const workerRef = useRef(null);
  const searchRef = useRef(null);
  const sideRef = useRef('w');
  const tierRef = useRef(1);
  const selectedRef = useRef(null);
  const gameRevisionRef = useRef(0);
  const gameIdRef = useRef(0);
  const scoredGamesRef = useRef(new Set());
  const tierLockedRef = useRef(false);
  const aboutCloseRef = useRef(null);
  const aboutTriggerRef = useRef(null);
  const modalRef = useRef(null);
  const audioContextRef = useRef(null);
  const mutedRef = useRef(false);
  const toastTimerRef = useRef(null);
  const manualResultRef = useRef(null);
  const premoveRef = useRef(null);
  const drawCooldownRef = useRef(false);
  const confirmResignRef = useRef(false);
  const confirmResignTimerRef = useRef(null);
  const linesRef = useRef(null);
  const staleBestmovesRef = useRef(0);
  const [ratingLoad] = useState(() => readRatingProfile());
  const [profile, setProfile] = useState(ratingLoad.profile);
  const profileRef = useRef(ratingLoad.profile);
  const [storageWarning, setStorageWarning] = useState(ratingLoad.warning);
  const [archiveLoad] = useState(() => readPgnArchive());
  const [pgnArchive, setPgnArchive] = useState(archiveLoad.archive);
  const pgnArchiveRef = useRef(archiveLoad.archive);
  const [archiveWarning, setArchiveWarning] = useState(archiveLoad.warning);
  const [archiveStatus, setArchiveStatus] = useState('');
  const [tierLocked, setTierLocked] = useState(false);
  const [scoreMessage, setScoreMessage] = useState('');
  const [aboutOpen, setAboutOpen] = useState(false);
  const [manualResult, setManualResult] = useState(null);
  const [premove, setPremove] = useState(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [drawCooldown, setDrawCooldown] = useState(false);
  const [offeringDraw, setOfferingDraw] = useState(false);
  const [linesState, setLinesState] = useState(null);
  const [lastBotLines, setLastBotLines] = useState(null);
  const [linesOpen, setLinesOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth > 760 : true));
  const [version, setVersion] = useState(0);
  const [side, setSide] = useState('w');
  const [tierId, setTierId] = useState(1);
  const [selected, setSelected] = useState(null);
  const [promotion, setPromotion] = useState(null);
  const [ready, setReady] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState('');
  const [lastBotMove, setLastBotMove] = useState(null);
  const [compare, setCompare] = useState('');
  const [flipped, setFlipped] = useState(false);
  const [muted, setMuted] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const [toast, setToast] = useState('');
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const tier = TIERS[tierId - 1];

  useEffect(() => {
    if (!aboutOpen) return undefined;
    aboutCloseRef.current?.focus();
    return () => aboutTriggerRef.current?.focus();
  }, [aboutOpen]);

  function showToast(text) {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 2400);
  }

  function scoreFinishedGame(explicitResult) {
    const result = explicitResult || getPlayerResult(gameRef.current, sideRef.current);
    if (!result) return;
    const scored = recordGameOnce(scoredGamesRef.current, gameIdRef.current, profileRef.current, result, tierRef.current);
    if (!scored.scored) return;
    const pgnResult = result === 'draw'
      ? '1/2-1/2'
      : ((result === 'win') === (sideRef.current === 'w') ? '1-0' : '0-1');
    gameRef.current.setHeader('Result', pgnResult);
    profileRef.current = scored.profile;
    setProfile(scored.profile);
    const saved = saveRatingProfile(scored.profile);
    setStorageWarning(saved.warning);
    const nextArchive = appendFinishedGamePgn(pgnArchiveRef.current, gameRef.current.pgn());
    pgnArchiveRef.current = nextArchive;
    setPgnArchive(nextArchive);
    const savedArchive = savePgnArchive(nextArchive);
    setArchiveWarning(savedArchive.warning);
    const change = `${scored.match.change > 0 ? '+' : ''}${scored.match.change}`;
    setScoreMessage(`${result === 'win' ? 'Win' : result === 'loss' ? 'Loss' : 'Draw'} recorded: ${change} points · rating ${scored.profile.rating}.`);
  }

  function cancelActiveJob() {
    const job = searchRef.current;
    if (!job) return;
    clearJobTimers(job);
    searchRef.current = null;
    // A live searching job emits exactly one more bestmove after `stop`;
    // shield the next job from mistaking it for its own result. Jobs that
    // never searched (phase 'ready') or already finished emit nothing, so
    // shielding for them would swallow the next real bestmove instead.
    if (job.phase === 'searching' && !job.staleShielded) {
      job.staleShielded = true;
      staleBestmovesRef.current += 1;
      workerRef.current?.postMessage('stop');
    }
    if (job.compare || job.evaluate) job.reject(new Error('cancelled'));
  }

  function clearPremove(silent = true) {
    premoveRef.current = null;
    setPremove(null);
    if (!silent) showToast('Premove cancelled');
  }

  function endGameManually(kind) {
    gameRevisionRef.current += 1;
    cancelActiveJob();
    workerRef.current?.postMessage('stop');
    setThinking(false);
    setOfferingDraw(false);
    clearPremove();
    confirmResignRef.current = false;
    setConfirmResign(false);
    if (confirmResignTimerRef.current) window.clearTimeout(confirmResignTimerRef.current);
    linesRef.current = null;
    setLinesState(null);
    setLastBotLines(null);
    manualResultRef.current = kind;
    setManualResult(kind);
    tierLockedRef.current = true;
    setTierLocked(true);
    selectedRef.current = null;
    setSelected(null);
    setPromotion(null);
    scoreFinishedGame(kind === 'resigned' ? 'loss' : 'draw');
    refresh();
  }

  function executeQueuedPremove() {
    const queued = premoveRef.current;
    if (!queued) return;
    premoveRef.current = null;
    setPremove(null);
    const current = gameRef.current;
    if (manualResultRef.current || current.isGameOver() || current.turn() !== sideRef.current) return;
    if (searchRef.current?.evaluate) cancelActiveJob();
    const played = applyPremove(current, queued, sideRef.current);
    if (!played) {
      showToast('Premove cancelled');
      return;
    }
    linesRef.current = null;
    setLinesState(null);
    setLastBotLines(null);
    tierLockedRef.current = true;
    setTierLocked(true);
    gameRevisionRef.current += 1;
    selectedRef.current = null;
    setSelected(null);
    setPromotion(null);
    setLastBotMove(null);
    setCompare('');
    playMoveSound(played);
    refresh();
    scoreFinishedGame();
  }

  function primeAudio() {
    if (mutedRef.current) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    try {
      if (!audioContextRef.current) audioContextRef.current = new AudioContextClass();
      if (audioContextRef.current.state === 'suspended') audioContextRef.current.resume().catch(() => {});
    } catch { /* Audio is an optional enhancement; chess remains fully usable. */ }
  }

  function playMoveSound(move) {
    if (mutedRef.current || !audioContextRef.current) return;
    const current = gameRef.current;
    const sound = current.isCheckmate() ? 'mate' : current.isCheck() ? 'check' : move.captured ? 'capture' : 'move';
    try { playChessSound(audioContextRef.current, sound); } catch { /* Ignore unsupported audio playback. */ }
  }

  function applyBotMove(chosen, explanation, displayLines = []) {
    const current = gameRef.current;
    if (manualResultRef.current) return;
    if (current.turn() === sideRef.current) return;
    const move = current.move({
      from: chosen.from,
      to: chosen.to,
      ...(chosen.promotion ? { promotion: chosen.promotion } : {}),
    });
    if (!move) throw new Error('Illegal bot move');
    setLastBotMove({ san: move.san, from: move.from, to: move.to, promotion: move.promotion, ...explanation });
    setLastBotLines(displayLines.length ? { rows: displayLines, depth: displayLines[0].depth } : null);
    if (explanation.book) {
      linesRef.current = null;
      setLinesState(null);
    }
    playMoveSound(move);
    refresh();
    scoreFinishedGame();
    if (current.isGameOver()) {
      clearPremove();
      selectedRef.current = null;
      setSelected(null);
    } else if (!manualResultRef.current) {
      drawCooldownRef.current = false;
      setDrawCooldown(false);
      executeQueuedPremove();
    }
  }

  // Starting a new worker invalidates any active search and its callbacks.
  const startWorker = useCallback(() => {
    const oldJob = searchRef.current;
    if (oldJob) {
      clearJobTimers(oldJob);
      if (oldJob.compare || oldJob.evaluate) oldJob.reject(new Error('cancelled'));
    }
    if (workerRef.current) workerRef.current.terminate();
    searchRef.current = null;
    staleBestmovesRef.current = 0;
    setThinking(false);
    setOfferingDraw(false);
    setReady(false);
    setError('');

    const worker = new Worker(`${import.meta.env.BASE_URL}engines/stockfish-19-lite-single.js`);
    workerRef.current = worker;
    worker.onmessage = (event) => {
      if (workerRef.current !== worker) return;
      for (const line of String(event.data).split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed === 'uciok') {
          worker.postMessage(`setoption name MultiPV value ${MULTI_PV}`);
          worker.postMessage('isready');
        } else if (trimmed === 'readyok') {
          setReady(true);
          const job = searchRef.current;
          if (job?.phase === 'ready') {
            job.phase = 'searching';
            const moves = job.historyUci.join(' ');
            worker.postMessage(`position startpos${moves ? ` moves ${moves}` : ''}`);
            worker.postMessage(job.evaluate
              ? `go depth ${job.evalDepth} nodes ${job.evalNodes}`
              : `go depth ${job.tier.depth} nodes ${job.tier.nodes}`);
          }
        } else if (trimmed.startsWith('info ')) {
          const job = searchRef.current;
          const info = parseInfo(trimmed);
          if (job && info) {
            if (!job.depths.has(info.depth)) job.depths.set(info.depth, new Map());
            job.depths.get(info.depth).set(info.multiPV, info);
            if (!job.evaluate && !job.compare && info.depth !== job.lastLiveDepth) {
              const live = displayLinesFromJob(job, job.position);
              if (live.length) {
                job.lastLiveDepth = info.depth;
                linesRef.current = { fen: job.position, perspective: 'bot', rows: live, depth: live[0].depth };
                setLinesState(linesRef.current);
              }
            }
          }
        } else if (trimmed.startsWith('bestmove ')) {
          if (staleBestmovesRef.current > 0) {
            staleBestmovesRef.current -= 1;
            continue;
          }
          const job = searchRef.current;
          if (!job) continue;
          clearJobTimers(job);
          searchRef.current = null;
          if (!job.evaluate) setThinking(false);
          const current = gameRef.current;
          const stillCurrent = (job.compare || job.evaluate)
            ? current.fen() === job.guardFen && gameRevisionRef.current === job.revision && !manualResultRef.current
            : current.fen() === job.position && gameRevisionRef.current === job.revision && !manualResultRef.current;
          if (!stillCurrent) {
            if (job.compare || job.evaluate) job.reject(new Error('position changed'));
            continue;
          }
          try {
            if (job.evaluate) {
              const rows = displayLinesFromJob(job, job.position);
              const top = rows[0] || null;
              if (top) {
                linesRef.current = { fen: job.position, perspective: 'user', rows, depth: top.depth };
                setLinesState(linesRef.current);
              }
              job.resolve({ topLine: top, rows });
              continue;
            }
            const lines = latestCompleteLines(job, job.position);
            const display = buildDisplayLines(job.position, lines);
            if (!job.compare && display.length) {
              linesRef.current = { fen: job.position, perspective: 'bot', rows: display, depth: display[0].depth };
              setLinesState(linesRef.current);
            }
            const { chosen, explanation } = chooseFromCandidates(
              job.position, lines, job.tier, job.history, trimmed.split(/\s+/)[1],
            );
            if (job.compare) job.resolve({ chosen, explanation });
            else applyBotMove(chosen, explanation, display);
          } catch (searchError) {
            if (job.compare || job.evaluate) job.reject(searchError);
            else setError('Stockfish could not choose a legal move. Start a new game to try again.');
          }
        }
      }
    };
    worker.onerror = () => {
      if (workerRef.current !== worker) return;
      const job = searchRef.current;
      if (job) {
        clearJobTimers(job);
        searchRef.current = null;
        if (job.compare || job.evaluate) job.reject(new Error('worker error'));
      }
      setOfferingDraw(false);
      setReady(false);
      setThinking(false);
      setError('Stockfish could not load. Reload the page to try again.');
    };
    worker.postMessage('uci');
  }, []);

  useEffect(() => {
    startWorker();
    return () => {
      if (workerRef.current) workerRef.current.terminate();
      workerRef.current = null;
      searchRef.current = null;
    };
  }, [startWorker]);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    if (confirmResignTimerRef.current) window.clearTimeout(confirmResignTimerRef.current);
  }, []);

  const game = gameRef.current;

  // Opening book moves are played outright at every tier and carry no engine score.
  useEffect(() => {
    const current = gameRef.current;
    const worker = workerRef.current;
    if (searchRef.current?.evaluate) cancelActiveJob();
    if (error || !ready || !worker || manualResultRef.current || current.isGameOver() || current.turn() === sideRef.current || searchRef.current || thinking) return;
    const activeTier = TIERS[tierRef.current - 1];
    const bookMove = openingBookMove(current);
    if (bookMove) {
      const style = styleBonus(Chess, current, bookMove);
      try {
        applyBotMove(bookMove, { cp: null, styleTotal: style.total, parts: style.parts, candidates: 1, book: true });
        return;
      } catch { /* If a book entry is not legal in this position, ask the engine. */ }
    }

    const history = current.history();
    const historyMoves = current.history({ verbose: true });
    const job = {
      position: current.fen(),
      guardFen: current.fen(),
      revision: gameRevisionRef.current,
      history,
      historyUci: historyToUci(historyMoves),
      depths: new Map(),
      tier: activeTier,
      phase: 'ready',
      compare: false,
      evaluate: false,
      timer: null,
      watchdog: null,
      timedOut: false,
    };
    searchRef.current = job;
    setThinking(true);
    worker.postMessage(`setoption name MultiPV value ${multiPvForTier(job.tier)}`);
    worker.postMessage('isready');
    job.timer = window.setTimeout(() => {
      if (searchRef.current !== job) return;
      job.timedOut = true;
      worker.postMessage('stop');
      job.watchdog = window.setTimeout(() => {
        if (searchRef.current !== job) return;
        searchRef.current = null;
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        setThinking(false);
        setReady(false);
        if (job.compare) job.reject(new Error('timeout'));
        else setError('Stockfish did not respond to stop. Reload the page to continue.');
      }, 4000);
    }, MAX_SEARCH_MS);
  }, [ready, version, side, thinking, error]);

  // Idle analysis: on the user's turn with no search running, evaluate the
  // current position (MultiPV 3, depth 10 cap) so Lines stays current for the
  // user too. Cancelled implicitly by revision guards on any move/new game.
  useEffect(() => {
    const current = gameRef.current;
    const worker = workerRef.current;
    if (!canStartIdleAnalysis({
      ready, error, thinking, gameOver: current.isGameOver(), manualEnded: manualResult,
      turn: current.turn(), playerSide: side, hasWorker: Boolean(worker), hasSearch: Boolean(searchRef.current),
    })) return undefined;
    const fen = current.fen();
    if (linesRef.current?.fen === fen && linesRef.current.perspective === 'user') return undefined;
    const history = current.history();
    const historyMoves = current.history({ verbose: true });
    let settled = false;
    const job = {
      position: fen,
      guardFen: fen,
      revision: gameRevisionRef.current,
      history,
      historyUci: historyToUci(historyMoves),
      depths: new Map(),
      tier: TIERS[tierRef.current - 1],
      phase: 'ready',
      compare: false,
      evaluate: true,
      idle: true,
      evalDepth: IDLE_ANALYSIS.depth,
      evalNodes: IDLE_ANALYSIS.nodes,
      resolve: () => { settled = true; },
      reject: () => { settled = true; },
      timer: null,
      watchdog: null,
      timedOut: false,
    };
    searchRef.current = job;
    worker.postMessage(`setoption name MultiPV value ${IDLE_ANALYSIS.multiPV}`);
    worker.postMessage('isready');
    job.timer = window.setTimeout(() => {
      if (searchRef.current !== job) return;
      job.timedOut = true;
      worker.postMessage('stop');
      job.watchdog = window.setTimeout(() => {
        if (searchRef.current !== job) return;
        searchRef.current = null;
        settled = true;
      }, 4000);
    }, MAX_SEARCH_MS);
    return () => {
      if (searchRef.current === job) {
        // Stop the worker search and shield its eventual bestmove, otherwise
        // that stale bestmove can be mistaken for the next job's result.
        cancelActiveJob();
        settled = true;
      }
    };
  }, [ready, version, side, thinking, error, manualResult]);

  function newGame(chosenSide = sideRef.current) {
    gameRevisionRef.current += 1;
    gameIdRef.current += 1;
    tierLockedRef.current = false;
    setTierLocked(false);
    manualResultRef.current = null;
    setManualResult(null);
    premoveRef.current = null;
    setPremove(null);
    drawCooldownRef.current = false;
    setDrawCooldown(false);
    confirmResignRef.current = false;
    setConfirmResign(false);
    if (confirmResignTimerRef.current) window.clearTimeout(confirmResignTimerRef.current);
    linesRef.current = null;
    setLinesState(null);
    setLastBotLines(null);
    setOfferingDraw(false);
    sideRef.current = chosenSide;
    setSide(chosenSide);
    setFlipped(false);
    gameRef.current = new Chess();
    selectedRef.current = null;
    setSelected(null);
    setPromotion(null);
    setLastBotMove(null);
    setCompare('');
    setCopyStatus('');
    setToast('');
    setScoreMessage('');
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    primeAudio();
    startWorker();
    refresh();
  }

  function chooseTier(nextTier) {
    if (thinking || tierLockedRef.current || nextTier === tierRef.current) return;
    tierRef.current = nextTier;
    setTierId(nextTier);
    setCompare('');
  }

  function tryMove(from, to, promotedPiece) {
    const current = gameRef.current;
    if (!ready || thinking || manualResultRef.current || current.isGameOver() || current.turn() !== sideRef.current) return false;
    if (searchRef.current?.evaluate) cancelActiveJob();
    const moves = current.moves({ square: from, verbose: true }).filter((move) => move.to === to);
    if (!moves.length) return false;
    if (moves.some((move) => move.promotion) && !promotedPiece) {
      setPromotion({ from, to });
      return false;
    }
    try {
      primeAudio();
      const move = current.move({ from, to, ...(promotedPiece ? { promotion: promotedPiece } : {}) });
      if (!move) return false;
      linesRef.current = null;
      setLinesState(null);
      setLastBotLines(null);
      tierLockedRef.current = true;
      setTierLocked(true);
      gameRevisionRef.current += 1;
      premoveRef.current = null;
      setPremove(null);
      selectedRef.current = null;
      setSelected(null);
      setPromotion(null);
      setLastBotMove(null);
      setCompare('');
      playMoveSound(move);
      refresh();
      scoreFinishedGame();
      return true;
    } catch { return false; }
  }

  function undoMove() {
    if (thinking) return;
    if (searchRef.current?.evaluate) cancelActiveJob();
    if (searchRef.current) return;
    if (scoredGamesRef.current.has(gameIdRef.current)) return;
    const current = gameRef.current;
    if (!getUndoPlyCount(current.history({ verbose: true }), sideRef.current)) return;
    gameRevisionRef.current += 1;
    premoveRef.current = null;
    setPremove(null);
    linesRef.current = null;
    setLinesState(null);
    setLastBotLines(null);
    undoPlayerTurn(current, sideRef.current);
    selectedRef.current = null;
    setSelected(null);
    setPromotion(null);
    setLastBotMove(null);
    setCompare('');
    setCopyStatus('');
    refresh();
  }

  async function copyPgn() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(gameRef.current.pgn());
      setCopyStatus('PGN copied.');
      setToast('Copied!');
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setToast(''), 2400);
    } catch {
      setCopyStatus('Copy unavailable here; allow clipboard access or use a secure browser context.');
      setToast('');
    }
  }

  async function copyAllPgns() {
    const allPgns = joinArchivedPgns(pgnArchiveRef.current);
    if (!allPgns) {
      setArchiveStatus('No finished games to copy yet');
      setToast('No finished games to copy yet');
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setToast(''), 2400);
      return;
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(allPgns);
      setArchiveStatus('All saved PGNs copied.');
      setToast('Copied!');
    } catch {
      setArchiveStatus('Copy unavailable here; long-press the text above to select and copy it.');
      setToast('');
      return;
    }
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 2400);
  }

  function onSquareClick({ square }) {
    const current = gameRef.current;
    if (!ready || manualResultRef.current || current.isGameOver() || promotion) return;
    if (current.turn() !== sideRef.current) {
      // Bot's turn: queue/replace/cancel the single premove.
      if (selectedRef.current && selectedRef.current !== square) {
        const from = selectedRef.current;
        selectedRef.current = null;
        setSelected(null);
        if (premoveRef.current && premoveRef.current.from === from && premoveRef.current.to === square) {
          clearPremove();
        } else {
          premoveRef.current = { from, to: square };
          setPremove(premoveRef.current);
        }
        return;
      }
      if (premoveRef.current && square === premoveRef.current.to) {
        clearPremove();
        return;
      }
      const piece = current.get(square);
      const next = piece?.color === sideRef.current ? square : null;
      selectedRef.current = next;
      setSelected(next);
      return;
    }
    if (thinking) return;
    if (selectedRef.current && selectedRef.current !== square && tryMove(selectedRef.current, square)) return;
    const piece = current.get(square);
    const next = piece?.color === sideRef.current ? square : null;
    selectedRef.current = next;
    setSelected(next);
  }

  function handleResign() {
    const current = gameRef.current;
    if (!ready || thinking || offeringDraw || manualResultRef.current || current.isGameOver()) return;
    if (!confirmResignRef.current) {
      confirmResignRef.current = true;
      setConfirmResign(true);
      if (confirmResignTimerRef.current) window.clearTimeout(confirmResignTimerRef.current);
      confirmResignTimerRef.current = window.setTimeout(() => {
        confirmResignRef.current = false;
        setConfirmResign(false);
      }, 4000);
      return;
    }
    endGameManually('resigned');
  }

  async function offerDraw() {
    const current = gameRef.current;
    const worker = workerRef.current;
    // Idle line analysis must not block an explicit draw offer: cancel it
    // (its stale bestmove is shielded) and let this evaluation run instead.
    if (searchRef.current?.evaluate && searchRef.current?.idle) cancelActiveJob();
    if (!ready || thinking || offeringDraw || drawCooldownRef.current || manualResultRef.current
      || !worker || searchRef.current || current.isGameOver() || current.turn() !== sideRef.current) return;
    const fen = current.fen();
    const revision = gameRevisionRef.current;
    const botColor = sideRef.current === 'w' ? 'b' : 'w';
    setOfferingDraw(true);
    try {
      const { topLine } = await new Promise((resolve, reject) => {
        const historyMoves = current.history({ verbose: true });
        const job = {
          position: fen,
          guardFen: fen,
          revision,
          history: current.history(),
          historyUci: historyToUci(historyMoves),
          depths: new Map(),
          tier: TIERS[tierRef.current - 1],
          phase: 'ready',
          compare: false,
          evaluate: true,
          evalDepth: Math.min(TIERS[tierRef.current - 1].depth, 12),
          evalNodes: 100000,
          resolve,
          reject,
          timer: null,
          watchdog: null,
          timedOut: false,
        };
        searchRef.current = job;
        job.timer = window.setTimeout(() => {
          if (searchRef.current !== job) return;
          job.timedOut = true;
          worker.postMessage('stop');
          job.watchdog = window.setTimeout(() => {
            if (searchRef.current !== job) return;
            searchRef.current = null;
            worker.terminate();
            if (workerRef.current === worker) workerRef.current = null;
            setReady(false);
            reject(new Error('timeout'));
          }, 4000);
        }, MAX_SEARCH_MS);
        worker.postMessage(`setoption name MultiPV value ${multiPvForTier(job.tier)}`);
        worker.postMessage('isready');
      });
      if (gameRevisionRef.current !== revision || gameRef.current.fen() !== fen || manualResultRef.current) return;
      if (gameRef.current.isGameOver()) return;
      if (botAcceptsDraw(topLine, botColor, gameRef.current.turn())) {
        endGameManually('draw-agreed');
      } else {
        drawCooldownRef.current = true;
        setDrawCooldown(true);
        showToast('JesDaGoat1 declines the draw');
      }
    } catch {
      if (gameRevisionRef.current === revision && gameRef.current.fen() === fen && !manualResultRef.current) {
        drawCooldownRef.current = true;
        setDrawCooldown(true);
        showToast('JesDaGoat1 declines the draw');
      }
    } finally {
      setOfferingDraw(false);
    }
  }

  async function compareLastMove() {
    const current = gameRef.current;
    const worker = workerRef.current;
    if (searchRef.current?.evaluate && searchRef.current?.idle) {
      cancelActiveJob();
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    if (!ready || thinking || manualResultRef.current || !worker || searchRef.current) return;
    const historyMoves = current.history({ verbose: true });
    const humanMoves = historyMoves.map((move, index) => ({ move, index }))
      .filter(({ move }) => move.color === sideRef.current);
    const lastHuman = humanMoves[humanMoves.length - 1];
    if (!lastHuman) { setCompare('Make a move first, then compare it here.'); return; }

    const before = cloneWithHistory(historyMoves.slice(0, lastHuman.index).map((item) => item.san));
    const activeTier = TIERS[tierRef.current - 1];
    const guardFen = current.fen();
    const revision = gameRevisionRef.current;
    setCompare('Checking what this tier would play…');
    const bookMove = openingBookMove(before);
    if (bookMove) {
      setCompare(lastHuman.move.san === bookMove.san
        ? `You played ${lastHuman.move.san} — the same opening-book move ${activeTier.name} chose.`
        : `You played ${lastHuman.move.san}. The opening book would choose ${bookMove.san} in that position.`);
      return;
    }

    setThinking(true);
    try {
      const result = await new Promise((resolve, reject) => {
        const beforeHistory = before.history();
        const beforeMoves = before.history({ verbose: true });
        const job = {
          position: before.fen(),
          guardFen,
          revision,
          history: beforeHistory,
          historyUci: historyToUci(beforeMoves),
          depths: new Map(),
          tier: activeTier,
          phase: 'ready',
          compare: true,
          resolve,
          reject,
          timer: null,
          watchdog: null,
          timedOut: false,
        };
        searchRef.current = job;
        job.timer = window.setTimeout(() => {
          if (searchRef.current !== job) return;
          job.timedOut = true;
          worker.postMessage('stop');
          job.watchdog = window.setTimeout(() => {
            if (searchRef.current !== job) return;
            searchRef.current = null;
            worker.terminate();
            if (workerRef.current === worker) workerRef.current = null;
            setThinking(false);
            setReady(false);
            reject(new Error('timeout'));
          }, 4000);
        }, MAX_SEARCH_MS);
        worker.postMessage(`setoption name MultiPV value ${multiPvForTier(job.tier)}`);
        worker.postMessage('isready');
      });
      if (gameRevisionRef.current !== revision || gameRef.current.fen() !== guardFen) return;
      const { chosen } = result;
      setCompare(lastHuman.move.san === chosen.san
        ? `You played ${lastHuman.move.san} — the same move ${activeTier.name} chose.`
        : `You played ${lastHuman.move.san}. ${activeTier.name} would choose ${chosen.san} in that position.`);
    } catch {
      if (gameRevisionRef.current === revision && gameRef.current.fen() === guardFen) {
        setCompare('Comparison could not finish within the search limit. Try again later.');
      }
    } finally {
      if (gameRevisionRef.current === revision) setThinking(false);
    }
  }

  const squareStyles = {};
  const history = game.history({ verbose: true });
  const last = history[history.length - 1];
  if (last) {
    squareStyles[last.from] = { backgroundColor: 'rgba(251, 214, 87, .45)' };
    squareStyles[last.to] = { backgroundColor: 'rgba(251, 214, 87, .6)' };
  }
  const inCheck = game.isCheck();
  const isMate = game.isCheckmate();
  const checkedKingSquare = (inCheck || isMate) ? kingSquareOf(game) : null;
  if (selected) {
    squareStyles[selected] = { backgroundColor: 'rgba(246, 199, 63, .72)' };
    for (const move of game.moves({ square: selected, verbose: true })) {
      squareStyles[move.to] = { boxShadow: 'inset 0 0 0 5px rgba(45, 82, 54, .55)' };
    }
  }
  if (checkedKingSquare) {
    squareStyles[checkedKingSquare] = {
      ...squareStyles[checkedKingSquare],
      backgroundColor: isMate ? 'rgba(192, 25, 25, .85)' : 'rgba(220, 38, 38, .55)',
      boxShadow: 'inset 0 0 0 4px rgba(153, 27, 27, .9)',
    };
  }
  if (premove) {
    squareStyles[premove.from] = {
      ...squareStyles[premove.from],
      backgroundColor: 'rgba(168, 85, 247, .55)',
      boxShadow: 'inset 0 0 0 4px rgba(168, 85, 247, .95)',
    };
    squareStyles[premove.to] = {
      ...squareStyles[premove.to],
      backgroundColor: 'rgba(168, 85, 247, .65)',
      boxShadow: 'inset 0 0 0 4px rgba(168, 85, 247, .95)',
    };
  }

  const analyzing = Boolean(searchRef.current?.evaluate && searchRef.current?.idle);
  const { status, banner } = getGameStatus(game, { error, ready, thinking, analyzing, manualResult, playerSide: side, tierName: tier.name });

  const botParts = lastBotMove?.parts ? Object.entries(lastBotMove.parts).filter(([, value]) => value) : [];
  const tierSearch = `Depth cap ${tier.depth} · ${tier.nodes.toLocaleString()} nodes max · MultiPV ${multiPvForTier(tier)}`;

  const summary = getGameSummary(game);
  const canUndo = getUndoPlyCount(history, sideRef.current) > 0 && !scoredGamesRef.current.has(gameIdRef.current);
  const gameEnded = Boolean(manualResult) || game.isGameOver();
  const resignDisabled = !ready || thinking || offeringDraw || gameEnded;
  const drawDisabled = !ready || thinking || offeringDraw || drawCooldown || gameEnded || game.turn() !== side;
  const boardOrientation = (side === 'w') !== flipped ? 'white' : 'black';

  function handleAboutKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      setAboutOpen(false);
    }
    if (event.key === 'Tab' && modalRef.current) {
      const focusable = [...modalRef.current.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])')]
        .filter((element) => !element.disabled);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  function toggleMute() {
    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    setMuted(nextMuted);
    if (!nextMuted) primeAudio();
  }

  return (
    <div className="app">
      <header className="header">
        <span className="mark" aria-hidden="true">♞</span>
        <div className="header-copy"><h1>JesDaGoat1</h1><p>Your chess style, across seven tiers</p></div>
        <div className="rating-summary" aria-label={`Informal local rating ${profile.rating}; peak ${profile.peak}; rank ${getRank(profile.rating)}`}>
          <span className="rating-current">{profile.rating} <small>rating</small></span>
          <span className="rank-badge">{getRank(profile.rating)}</span>
          <span className="rating-peak">Peak {profile.peak}</span>
        </div>
      </header>
      <main className="main-layout">
        <section className="tier-panel" aria-label="Choose JesDaGoat1 tier">
          <div className="tier-heading"><span className="eyebrow">BOT TIER</span><span className="tier-heading-right"><span className="tier-summary" title="Elo figures are user-specified target labels, not measured ratings." aria-label={`${tier.name} tier, reference target ${tier.label}; not measured or calibrated.`}>{tier.name} · {tier.label}</span><span className="tier-lock-status" aria-live="polite">{tierLocked ? 'Locked until new game' : 'Changeable before your first move'}</span></span></div>
          <div className="tier-grid" role="radiogroup" aria-label="Bot tier">
            {TIERS.map((option) => (
              <button key={option.id} type="button" role="radio" aria-checked={tierId === option.id}
                className={`tier-button${tierId === option.id ? ' active' : ''}`}
                disabled={thinking || tierLocked}
                onClick={() => chooseTier(option.id)}>
                <span>{option.label}</span><strong>{option.name}</strong>
              </button>
            ))}
          </div>
          <p className="tier-note">{tierSearch}. Searches stop at the first depth or node limit, or after 30 seconds. Target ratings are reference values, not measured strengths. Tier choice locks after your first move; the shared automatic book opening does not lock it. Apex uses Stockfish lite and is not unlimited.</p>
          <div className="tags">{TAGS.map((tag) => <span key={tag}>{tag}</span>)}</div>
        </section>

        <div className="play-layout">
          <section className="game-column" aria-label="Current game">
            <div className="topline">
              <div><span className="eyebrow">YOU ARE PLAYING</span><div className="player">{side === 'w' ? 'White' : 'Black'}</div></div>
              <div className="status" role="status" aria-live="polite"><span className={ready ? 'dot ready' : 'dot'} />{status}</div>
            </div>
            {banner && <div className={banner.className} role="alert">{banner.text}</div>}
            <div className="board-wrap" aria-label="Interactive chessboard">
              <Chessboard options={{
                id: 'practice-board',
                position: game.fen(),
                boardOrientation,
                boardStyle: { width: '100%', borderRadius: '12px', overflow: 'hidden' },
                darkSquareStyle: { backgroundColor: '#6f9070' },
                lightSquareStyle: { backgroundColor: '#e9eedf' },
                squareStyles,
                showNotation: true,
                animationDurationInMs: 180,
                allowDrawingArrows: false,
                allowDragging: ready && !gameEnded && !promotion,
                canDragPiece: ({ piece }) => ready && !gameEnded && piece?.pieceType?.[0] === sideRef.current,
                onPieceDrop: ({ sourceSquare, targetSquare }) => {
                  if (!targetSquare) return false;
                  const current = gameRef.current;
                  if (current.turn() !== sideRef.current) {
                    if (premoveRef.current && premoveRef.current.from === sourceSquare && premoveRef.current.to === targetSquare) {
                      clearPremove();
                    } else {
                      premoveRef.current = { from: sourceSquare, to: targetSquare };
                      setPremove(premoveRef.current);
                    }
                    return true;
                  }
                  if (thinking) return false;
                  return tryMove(sourceSquare, targetSquare);
                },
                onSquareClick,
              }} />
            </div>
            {promotion && <div className="promotion" role="group" aria-label="Choose a promotion piece">
              <strong>Promote to:</strong>
              {['q', 'r', 'b', 'n'].map((p) => <button key={p} onClick={() => tryMove(promotion.from, promotion.to, p)}>{pieceNames[p]}</button>)}
            </div>}
            <p className="hint">Drag a piece, or tap a piece and then a highlighted square. While JesDaGoat1 thinks, tap your next move to premove it (promotions premove as queen).</p>
            <div className="buttons game-controls" aria-label="Game controls">
              <button className="primary" onClick={() => newGame(side)}>New game</button>
              <button onClick={() => newGame(Math.random() < 0.5 ? 'w' : 'b')}>Play Random</button>
              <button onClick={undoMove} disabled={!canUndo || thinking} title={scoredGamesRef.current.has(gameIdRef.current) ? 'This result is locked; start a new game to prevent replaying a scored match' : thinking ? 'Undo is unavailable while the engine is thinking' : undefined}>Undo Move</button>
              <button onClick={() => setFlipped((value) => !value)} aria-pressed={flipped}>Flip Board</button>
              <button onClick={toggleMute} aria-pressed={muted}>{muted ? 'Unmute sounds' : 'Mute sounds'}</button>
              <button onClick={() => newGame('w')} disabled={side === 'w'}>Play White</button>
              <button onClick={() => newGame('b')} disabled={side === 'b'}>Play Black</button>
              <button type="button" className="draw-button" onClick={offerDraw} disabled={drawDisabled}>Offer Draw</button>
              <button type="button" className="resign-button" onClick={handleResign} disabled={resignDisabled}>{confirmResign ? 'Confirm resign?' : 'Resign'}</button>
            </div>
          </section>

          <aside className="details-column" aria-label="Scrollable game details" tabIndex="0">
            <section className="panel rating-panel" aria-label="Your rating and results by bot tier">
              <div className="panel-heading"><h2>Record by tier</h2><span className="rating-record-total">W / L / D</span></div>
              <p className="rating-caption">Rating {profile.rating} · peak {profile.peak} · {getRank(profile.rating)}</p>
              {storageWarning && <p className="storage-warning" role="status">{storageWarning}</p>}
              {scoreMessage && <p className="score-message" role="status" aria-live="polite">{scoreMessage}</p>}
              <table className="tier-records" aria-label="Wins, losses and draws against each bot tier">
                <thead><tr><th scope="col">Tier</th><th scope="col">Wins</th><th scope="col">Losses</th><th scope="col">Draws</th></tr></thead>
                <tbody>{TIERS.map((option) => {
                  const counts = profile.byTier[option.id];
                  return <tr key={option.id}><th scope="row">{option.name}</th><td>{counts.wins}</td><td>{counts.losses}</td><td>{counts.draws}</td></tr>;
                })}</tbody>
              </table>
              <h3 className="recent-heading">Recent matches</h3>
              {profile.matches.length ? <ol className="recent-matches" aria-label="Recent match results">
                {profile.matches.slice(0, 8).map((match, index) => {
                  const matchTier = TIERS.find((option) => option.id === match.tierId);
                  const resultLabel = match.result === 'win' ? 'Win' : match.result === 'loss' ? 'Loss' : 'Draw';
                  const changeLabel = `${match.change > 0 ? '+' : ''}${match.change}`;
                  return <li key={`${match.playedAt}-${index}`}><span>{matchTier?.name ?? `Tier ${match.tierId}`} · {resultLabel}</span><strong>{changeLabel} · {match.rating}</strong></li>;
                })}
              </ol> : <p className="muted">Completed results appear here.</p>}
            </section>
            <MaterialPanel summary={summary} />
            <LinesPanel
              lines={linesState?.rows || []}
              perspective={linesState?.perspective || 'user'}
              chosenUci={lastBotMove ? `${lastBotMove.from}${lastBotMove.to}${lastBotMove.promotion || ''}` : null}
              lastBotLines={lastBotLines}
              thinking={thinking}
              depth={linesState?.depth || null}
              open={linesOpen}
              onToggle={() => setLinesOpen((value) => !value)}
            />
            <MoveHistoryPanel
              history={history}
              onCopy={copyPgn}
              copyStatus={copyStatus}
              archiveText={joinArchivedPgns(pgnArchive)}
              archiveWarning={archiveWarning}
              archiveStatus={archiveStatus}
              onCopyAll={copyAllPgns}
            />
            <section className="panel" aria-label="Bot move explanation">
              <h2>Why JesDaGoat1 played that</h2>
              {lastBotMove ? <>
                <p className="bot-move"><strong>{lastBotMove.san}</strong>
                  <span>{lastBotMove.book ? 'Opening book · no engine score' : lastBotMove.cp == null ? 'Legal fallback · score unavailable' : `Engine ${formatCp(lastBotMove.cp)} · style ${lastBotMove.styleTotal > 0 ? '+' : ''}${lastBotMove.styleTotal} cp · ${lastBotMove.candidates} candidates`}</span>
                </p>
                {botParts.length ? <ul className="bonus-list">
                  {botParts.map(([key, value]) => <li key={key}><span>{PART_LABELS[key] || key}</span><strong>{value > 0 ? '+' : ''}{value} cp</strong></li>)}
                </ul> : <p className="muted">{lastBotMove.book ? 'No style bonus applied to this opening-book move.' : lastBotMove.cp == null ? 'A legal move was selected without a complete safe MultiPV score; no engine score is shown.' : 'No style bonus on this move — the engine score decided it.'}</p>}
              </> : <p className="muted">The bot’s latest reasoning will appear here.</p>}
            </section>
            <section className="panel" aria-label="Compare your move">
              <h2>Compare your last move</h2>
              <p className="muted">See what the selected tier would have played instead.</p>
              <button className="compare-button" onClick={compareLastMove} disabled={!ready || thinking || !history.length}>Compare my last move</button>
              {compare && <p className="compare-result">{compare}</p>}
            </section>
          </aside>
        </div>
      </main>
      <footer>Rules by chess.js · Board by react-chessboard · Stockfish runs locally in your browser · <button ref={aboutTriggerRef} type="button" className="about-trigger" onClick={() => setAboutOpen(true)}>Fair Play &amp; About</button></footer>
      {toast && <div className="copy-toast" role="status" aria-live="polite">{toast}</div>}
      {aboutOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAboutOpen(false); }}>
        <section className="about-dialog" role="dialog" aria-modal="true" aria-labelledby="about-title" ref={modalRef} tabIndex="-1" onKeyDown={handleAboutKeyDown}>
          <div className="panel-heading"><h2 id="about-title">Fair Play &amp; About</h2><button ref={aboutCloseRef} type="button" className="modal-close" onClick={() => setAboutOpen(false)} aria-label="Close Fair Play and About">Close</button></div>
          <div className="about-copy">
            <h3>Play fair</h3>
            <p>For a meaningful personal estimate, please play unassisted—without an engine, hints, or outside move advice. This app cannot verify how a game is played.</p>
            <h3>Your local rating</h3>
            <p>Your rating starts at 400 and is saved in this browser’s localStorage only. There is no account or rating server. Clearing browser data, using private browsing, or switching browsers/devices can reset or separate your profile.</p>
            <p>After a completed win, loss, or draw, the rating uses standard Elo with K = 32 and the selected tier’s reference target (350, 850, 1350, 1850, 2350, 2850, or 3200). Your expected score is 1 / (1 + 10<sup>(target − your rating) / 400</sup>); the result score is 1, 0.5, or 0, and the change is rounded to a whole point. Per-tier W/L/D and a short recent log are saved with current and peak rating.</p>
            <p>These target ratings are unmeasured reference values, not a precise clone or calibrated Elo strength. Your score is an informal local estimate, not an official rating. The initial style adjustments were based on only eight user-provided wins, which is not enough to validate a rating model.</p>
            <h3>About the bot</h3>
            <p>All seven tiers share the same playstyle and run Stockfish 19 lite-single WASM in your browser; search limits and move selection differ by tier. The bot does not deliberately rubber-band or change its playstyle based on your score.</p>
            <p>Undo is available before a result is scored. Once a terminal game is recorded, Undo is locked for that game; start a new game to prevent replaying it for another score. Tier selection locks after your first move; the automatic opening-book move when you play Black does not lock it.</p>
          </div>
        </section>
      </div>}
    </div>
  );
}
