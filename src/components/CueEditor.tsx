import { useEffect, useState } from 'react';
import type { Cue } from '../core/types';
import { segmentGraphemes } from '../core/grapheme';

interface MsInputProps {
  value: number;
  label: string;
  testId: string;
  onCommit: (value: number) => string | null;
}

/** 整数毫秒输入：本地草稿，失焦/回车提交；失败回退并显示错误。 */
function MsInput({ value, label, testId, onCommit }: MsInputProps) {
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(String(value));
    setError(null);
  }, [value]);

  const commit = () => {
    const n = Number(draft);
    if (!/^-?\d+$/.test(draft.trim()) || !Number.isInteger(n)) {
      setError('必须是整数毫秒');
      setDraft(String(value));
      return;
    }
    const err = onCommit(n);
    if (err) {
      setError(err);
      setDraft(String(value));
    } else {
      setError(null);
    }
  };

  return (
    <label className="ms-input">
      <span className="ms-input-label">{label}</span>
      <input
        type="number"
        step={1}
        min={0}
        className={error ? 'invalid' : ''}
        value={draft}
        data-testid={testId}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setDraft(String(value));
            setError(null);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {error && <span className="field-error" data-testid={`${testId}-error`}>{error}</span>}
    </label>
  );
}

interface CueEditorProps {
  cue: Cue | null;
  timeMs: number;
  hasAdjacentNext: boolean;
  /** 校准轨当前映射时间（若校准可用）；编辑器仍编辑原轨（源时间），二者可对比 */
  calibratedTime?: { startMs: number; endMs: number } | null;
  onTextChange: (cueId: string, text: string) => void;
  onTextBlur: () => void;
  onTimeCommit: (cueId: string, patch: { startMs?: number; endMs?: number }) => string | null;
  onSetEdgeFromTime: (cueId: string, edge: 'start' | 'end') => void;
  onSplit: (cueId: string) => void;
  onMergeNext: (cueId: string) => void;
}

export function CueEditor({
  cue,
  timeMs,
  hasAdjacentNext,
  calibratedTime,
  onTextChange,
  onTextBlur,
  onTimeCommit,
  onSetEdgeFromTime,
  onSplit,
  onMergeNext,
}: CueEditorProps) {
  if (!cue) {
    return (
      <div className="panel cue-editor-empty" data-testid="cue-editor-empty">
        <h3>字幕编辑</h3>
        <p className="muted">在句表或时间轴中选择一条字幕，即可编辑原文与整数毫秒入出点。</p>
      </div>
    );
  }

  const graphemeCount = segmentGraphemes(cue.text).length;

  return (
    <div className="panel cue-editor" data-testid="cue-editor" data-cue-id={cue.id}>
      <h3>
        字幕编辑
        <span className="cue-id-tag" title="字幕 id">{cue.id.slice(0, 10)}</span>
      </h3>

      <label className="text-field">
        <span className="field-label">原文（换行即硬断行；合并以换行连接原文）</span>
        <textarea
          data-testid="cue-textarea"
          rows={4}
          value={cue.text}
          onChange={(e) => onTextChange(cue.id, e.target.value)}
          onBlur={onTextBlur}
          placeholder="输入字幕文字…"
        />
        <span className="field-meta">{graphemeCount} 个字素 · {cue.text.length} 个码元 · 组合字符按一个字素处理</span>
      </label>

      <div className="time-row">
        <MsInput
          label="入点 start (ms，含)"
          testId="input-start"
          value={cue.startMs}
          onCommit={(v) => onTimeCommit(cue.id, { startMs: v })}
        />
        <span className="time-duration">时长 {cue.endMs - cue.startMs}ms</span>
        <MsInput
          label="出点 end (ms，不含)"
          testId="input-end"
          value={cue.endMs}
          onCommit={(v) => onTimeCommit(cue.id, { endMs: v })}
        />
      </div>

      <div className="edge-now-row">
        <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-set-start-now" onClick={() => onSetEdgeFromTime(cue.id, 'start')}>
          入点 = 当前 {timeMs}ms
        </button>
        <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-set-end-now" onClick={() => onSetEdgeFromTime(cue.id, 'end')}>
          出点 = 当前 {timeMs}ms
        </button>
      </div>

      {calibratedTime && (
        <div className="calibrated-hint" data-testid="calibrated-hint">
          校准轨显示：<span className="mono">{calibratedTime.startMs}–{calibratedTime.endMs} ms</span>
          （原轨为源时间 {cue.startMs}–{cue.endMs} ms；此编辑器改的是原轨，不覆盖校准映射）
        </div>
      )}

      <div className="edit-actions">
        <button type="button" className="btn btn-secondary" data-testid="btn-split-editor" onClick={() => onSplit(cue.id)}>
          ✂ 拆分（指定内部时刻 + 字素边界）
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          data-testid="btn-merge-editor"
          onClick={() => onMergeNext(cue.id)}
          disabled={!hasAdjacentNext}
          title={hasAdjacentNext ? '与时间相邻的下一句合并' : '仅当存在端点相等且连续的下一句时可合并'}
        >
          ⇲ 与相邻下一句合并
        </button>
      </div>

      {cue.source.kind !== 'original' && (
        <div className="source-detail" data-testid="source-detail">
          来源关系：
          {cue.source.kind === 'split' && (
            <span>
              由句 <code>{cue.source.parentId}</code> 在 {cue.source.splitTimeMs}ms、字素边界 {cue.source.graphemeIndex} 拆分（根句 <code>{cue.source.rootId}</code>）
            </span>
          )}
          {cue.source.kind === 'merge' && <span>由 {cue.source.childIds.map((id) => <code key={id}>{id}</code>).join('、')} 合并，原文以换行连接</span>}
        </div>
      )}
    </div>
  );
}
