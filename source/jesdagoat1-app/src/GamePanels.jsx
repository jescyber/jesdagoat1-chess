const PIECE_GLYPHS = {
  w: { p: '♙', n: '♘', b: '♗', r: '♖', q: '♕' },
  b: { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛' },
};
const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };

function CapturedPieces({ color, pieces }) {
  return <span className="captured-pieces" aria-label={`${color === 'w' ? 'White' : 'Black'} pieces captured`}>
    {pieces.length ? pieces.map((type, index) => <span key={`${type}-${index}`} title={`${color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[type]}`} aria-hidden="true">{PIECE_GLYPHS[color][type]}</span>) : <span className="empty-capture" aria-hidden="true">—</span>}
  </span>;
}

export function MaterialPanel({ summary }) {
  const advantage = summary.advantage;
  const label = advantage ? `${advantage.color === 'w' ? 'White' : 'Black'} is ahead by ${advantage.points} ${advantage.points === 1 ? 'point' : 'points'}` : 'Material is equal';
  return <section className="panel material-panel" aria-label="Captured pieces and material">
    <div className="panel-heading"><h2>Material</h2><strong className="advantage" aria-live="polite">{advantage ? `${advantage.color === 'w' ? 'White' : 'Black'} +${advantage.points}` : 'Even'}</strong></div>
    <p className="material-scores" aria-label={label}><span>White {summary.material.w}</span><span>Black {summary.material.b}</span></p>
    <div className="capture-row"><span>White lost</span><CapturedPieces color="w" pieces={summary.captured.w} /></div>
    <div className="capture-row"><span>Black lost</span><CapturedPieces color="b" pieces={summary.captured.b} /></div>
  </section>;
}

export function MoveHistoryPanel({ history, onCopy, copyStatus, archiveText = '', archiveWarning = '', archiveStatus = '', onCopyAll }) {
  const plies = history.map((move, index) => `${index % 2 === 0 ? `${Math.floor(index / 2) + 1}. ` : ''}${move.san}`);
  return <section className="moves panel" aria-label="Move history">
    <div className="panel-heading"><h2>Move history</h2><button type="button" className="copy-button" onClick={onCopy}>Copy PGN</button></div>
    <div className="history-scroll" role="region" aria-label="Scrollable SAN move list" tabIndex="0">
      <p aria-live="polite">{plies.length ? plies.join(' ') : 'Your game starts here.'}</p>
    </div>
    <span className="copy-status" role="status" aria-live="polite">{copyStatus}</span>
    <div className="archive-block">
      <div className="panel-heading">
        <h3>Your saved PGNs</h3>
        <button type="button" className="copy-button copy-all-button" onClick={onCopyAll} disabled={!archiveText}>Copy All PGNs</button>
      </div>
      <p className="muted archive-hint">Tap Copy All, or select the text below to copy it. Finished games are saved on this device only.</p>
      {archiveWarning && <p className="archive-warning" role="status">{archiveWarning}</p>}
      <textarea
        className="archive-text"
        aria-label="Saved finished-game PGNs as plain text"
        readOnly
        rows={6}
        value={archiveText}
        placeholder={archiveText ? undefined : 'No finished games saved yet. Win, lose, or draw a game and its PGN will appear here.'}
      />
      <span className="copy-status archive-status" role="status" aria-live="polite">{archiveStatus}</span>
    </div>
  </section>;
}
