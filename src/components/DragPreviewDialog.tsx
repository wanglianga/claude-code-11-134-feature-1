import { useMemo, useState } from 'react';
import type { DragPlanBundle, DragStrategy } from '../core/drag';
import { formatMs } from '../core/time';

interface DragPreviewDialogProps {
  bundle: DragPlanBundle;
  onCancel: () => void;
  onConfirm: (strategy: DragStrategy) => void;
}

const STRATEGY_META: Record<DragStrategy, { name: string; desc: string }> = {
  clamp: {
    name: '夹紧（应用默认）',
    desc: '选句起点夹到紧邻后句允许的最近位置，其他句时标不变；未必到达指针目标。',
  },
  cascade: {
    name: '联动推送',
    desc: '优先到达指针目标，把所有受碰撞后句依次推到前句结束处；未碰撞后句不动，会改变后续同步。',
  },
};

/** 拖动提交前的完整预演确认：两路都列出全部受影响句与位移，确认后才原子提交。 */
export function DragPreviewDialog({ bundle, onCancel, onConfirm }: DragPreviewDialogProps) {
  const [strategy, setStrategy] = useState<DragStrategy>('clamp');
  const plan = bundle[strategy];
  const other: DragStrategy = strategy === 'clamp' ? 'cascade' : 'clamp';
  const otherPlan = bundle[other];

  const affectedCount = useMemo(() => plan.changes.length, [plan]);

  return (
    <div className="modal-overlay" data-testid="drag-dialog" role="dialog" aria-modal="true" aria-label="拖动预演确认">
      <div className="modal modal-wide">
        <header className="modal-header">
          <h2>拖动预演与确认</h2>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="取消">
            ✕
          </button>
        </header>

        <div className="modal-body">
          <p className="modal-lead">
            指针目标起点 <strong data-testid="desired-start">{bundle.desiredStartMs}ms</strong>
            （媒体长 {bundle.mediaDurationMs}ms，被拖句时长 {bundle.clamp.durationMs}ms，整句仅向后移动）。
            以下为所选策略的<strong>完整预演</strong>，确认后所有改动一次性原子提交（可 Ctrl+Z 撤销）。
          </p>

          <div className="strategy-switch" role="radiogroup" aria-label="冲突策略">
            {(['clamp', 'cascade'] as DragStrategy[]).map((s) => {
              const p = bundle[s];
              const active = strategy === s;
              return (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`strategy-card ${active ? 'active' : ''} ${p.rejected ? 'rejected' : ''}`}
                  data-testid={`strategy-${s}`}
                  onClick={() => setStrategy(s)}
                >
                  <span className="strategy-name">{STRATEGY_META[s].name}</span>
                  <span className="strategy-desc">{STRATEGY_META[s].desc}</span>
                  <span className="strategy-meta">
                    {p.rejected ? (
                      <em className="error-text">该方案被拒绝：{p.reason}</em>
                    ) : (
                      <>受影响句 {p.changes.length} 条 · {p.changes.some((c) => c.isSelected) ? '含选句' : ''}</>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          {plan.rejected ? (
            <div className="reject-box" data-testid="drag-rejected">
              <strong>整次拖动将被拒绝</strong>
              <p>{plan.reason}</p>
              <p className="muted">不会截短或删除任何字幕。请取消后调整指针位置，或改用入出点编辑。</p>
              {!otherPlan.rejected && (
                <button type="button" className="btn btn-secondary" onClick={() => setStrategy(other)}>
                  切换到「{STRATEGY_META[other].name}」查看可行预演
                </button>
              )}
            </div>
          ) : (
            <div className="preview-table-wrap">
              <table className="preview-table" data-testid="preview-table">
                <thead>
                  <tr>
                    <th>字幕</th>
                    <th>原区间 [起, 止)</th>
                    <th>新区间 [起, 止)</th>
                    <th>位移</th>
                    <th>角色</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.changes.map((ch) => (
                    <tr key={ch.cueId} className={ch.isSelected ? 'row-selected' : 'row-linked'} data-testid="preview-row" data-cue-id={ch.cueId}>
                      <td className="preview-text">{ch.textPreview}</td>
                      <td className="mono">
                        {ch.oldStartMs}–{ch.oldEndMs}
                      </td>
                      <td className="mono new-time" data-testid={`new-time-${ch.cueId}`}>
                        {ch.newStartMs}–{ch.newEndMs}
                      </td>
                      <td className={`mono delta ${ch.deltaMs > 0 ? 'delta-forward' : ''}`}>
                        {ch.deltaMs > 0 ? `+${ch.deltaMs}` : ch.deltaMs}ms
                      </td>
                      <td>{ch.isSelected ? <span className="tag tag-primary">被拖句</span> : <span className="tag tag-warn">联动句</span>}</td>
                    </tr>
                  ))}
                  {plan.changes.length === 0 && (
                    <tr>
                      <td colSpan={5} className="muted">
                        夹紧结果与原位置相同（已被邻句/媒体边界夹住），没有需要提交的位移。
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              <p className="preview-summary" data-testid="preview-summary">
                本方案共影响 <strong>{affectedCount}</strong> 条字幕；未列出的句时标完全不变。
                时间码对照：当前播放 {formatMs(bundle.desiredStartMs)} 附近。
              </p>
            </div>
          )}
        </div>

        <footer className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onCancel} data-testid="drag-cancel">
            取消（不提交）
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={plan.rejected || plan.changes.length === 0}
            onClick={() => onConfirm(strategy)}
            data-testid="drag-confirm"
          >
            确认原子提交（{strategy === 'clamp' ? '夹紧' : '联动'} · {plan.changes.length} 句）
          </button>
        </footer>
      </div>
    </div>
  );
}
