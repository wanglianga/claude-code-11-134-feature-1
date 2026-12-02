import { useMemo, useState } from 'react';
import type { Cue } from '../core/types';
import { segmentGraphemes, splitTextAtGrapheme } from '../core/grapheme';
import type { SplitRequest } from '../core/cues';

interface SplitDialogProps {
  cue: Cue;
  defaultSplitMs: number;
  onCancel: () => void;
  onConfirm: (req: SplitRequest) => void;
}

/** 拆分对话框：严格内部整数时刻 + 严格内部字素边界，双约束实时校验与预览。 */
export function SplitDialog({ cue, defaultSplitMs, onCancel, onConfirm }: SplitDialogProps) {
  const graphemes = useMemo(() => segmentGraphemes(cue.text), [cue.text]);
  const maxG = graphemes.length - 1;
  const [g, setG] = useState<number>(() => Math.min(Math.max(1, Math.floor(graphemes.length / 2)), Math.max(1, maxG)));
  const [msDraft, setMsDraft] = useState(String(defaultSplitMs));

  const ms = Number(msDraft);
  const msValid = Number.isInteger(ms) && cue.startMs < ms && ms < cue.endMs;
  const gValid = Number.isInteger(g) && g > 0 && g < graphemes.length;
  const parts = gValid ? splitTextAtGrapheme(cue.text, g) : null;
  const canConfirm = msValid && gValid && parts !== null;

  const boundaryAfter = (index: number) => {
    // 点击第 index 个字素之后的间隙 → g = index+1
    const next = index + 1;
    if (next > 0 && next < graphemes.length) setG(next);
  };

  return (
    <div className="modal-overlay" data-testid="split-dialog" role="dialog" aria-modal="true" aria-label="拆分字幕">
      <div className="modal">
        <header className="modal-header">
          <h2>拆分字幕</h2>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="取消">✕</button>
        </header>

        <div className="modal-body">
          <div className="split-time-field">
            <label className="field-label">
              拆分时刻（整数毫秒，必须严格位于 [{cue.startMs}, {cue.endMs}) 内部）
            </label>
            <input
              type="number"
              step={1}
              className={msValid ? '' : 'invalid'}
              value={msDraft}
              data-testid="split-ms-input"
              onChange={(e) => setMsDraft(e.target.value)}
            />
            {!msValid && <span className="field-error" data-testid="split-ms-error">时刻必须是 {cue.startMs} 与 {cue.endMs} 之间的整数</span>}
            <div className="split-quick">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMsDraft(String(Math.floor((cue.startMs + cue.endMs) / 2)))}>
                取中点 {Math.floor((cue.startMs + cue.endMs) / 2)}ms
              </button>
            </div>
          </div>

          <div className="split-grapheme-field">
            <label className="field-label">
              文本拆分边界（字素边界；组合字符/emoji 序列不可拆开）——点击字素之间的间隙或拖动滑块
            </label>
            <div className="grapheme-chips" data-testid="grapheme-chips">
              {graphemes.map((gr, i) => (
                <span key={i} className="grapheme-cell">
                  <span
                    className={`grapheme-chip ${i < g ? 'left' : ''} ${i === g - 1 ? 'boundary-last' : ''}`}
                    data-testid="grapheme-chip"
                    data-g-index={i}
                  >
                    {gr === '\n' ? '⏎' : gr}
                  </span>
                  {i < graphemes.length - 1 && (
                    <button
                      type="button"
                      className={`boundary-gap ${g === i + 1 ? 'active' : ''}`}
                      data-testid="boundary-gap"
                      data-boundary={i + 1}
                      title={`在第 ${i + 1} 个字素后拆分`}
                      onClick={() => boundaryAfter(i)}
                      aria-label={`在第 ${i + 1} 个字素后拆分`}
                    >
                      │
                    </button>
                  )}
                </span>
              ))}
            </div>
            <input
              type="range"
              min={1}
              max={Math.max(1, maxG)}
              step={1}
              value={Math.min(g, Math.max(1, maxG))}
              disabled={maxG < 1}
              data-testid="split-g-range"
              onChange={(e) => setG(Number(e.target.value))}
            />
            {!gValid && <span className="field-error">文本至少需要 2 个字素才能在内部边界拆分</span>}
          </div>

          <div className="split-preview" data-testid="split-preview">
            <div className="split-preview-col">
              <span className="tag tag-primary">左句 [{cue.startMs}, {msValid ? ms : '?'})</span>
              <p className="split-text" data-testid="split-left-text">{parts?.left ?? '—'}</p>
            </div>
            <div className="split-preview-col">
              <span className="tag tag-warn">右句 [{msValid ? ms : '?'}, {cue.endMs})</span>
              <p className="split-text" data-testid="split-right-text">{parts?.right ?? '—'}</p>
            </div>
          </div>
          <p className="muted">两个子句都会保留来源关系（parent/root 指向原句），拆分可通过 Ctrl+Z 撤销。</p>
        </div>

        <footer className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onCancel} data-testid="split-cancel">取消</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canConfirm}
            data-testid="split-confirm"
            onClick={() => canConfirm && onConfirm({ cueId: cue.id, splitMs: ms, graphemeIndex: g })}
          >
            确认拆分
          </button>
        </footer>
      </div>
    </div>
  );
}
