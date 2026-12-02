import { useEffect, useRef, useState } from 'react';
import type { Cue, ProjectDoc } from '../core/types';
import { pointerXToMs } from '../core/time';
import { planDragBundle, type DragPlanBundle } from '../core/drag';

interface TimelineProps {
  doc: ProjectDoc;
  /** 当前显示轨（校准可用时为校准轨）；拖动/手柄编辑仍作用于原轨 doc.cues */
  cues: Cue[];
  /** 校准轨只读：显示校准后位置，但拖动/手柄编辑作用于原轨，故禁用编辑 */
  readOnlyTiming?: boolean;
  timeMs: number;
  visibleId: string | null;
  selectedId: string | null;
  durationMs: number;
  onSelect: (cueId: string | null, seek?: boolean) => void;
  onSeek: (ms: number) => void;
  onRequestDragPreview: (bundle: DragPlanBundle) => void;
  onTimeEdit: (cueId: string, patch: { startMs?: number; endMs?: number }) => string | null;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

type Session =
  | { kind: 'scrub' }
  | {
      kind: 'move';
      cueId: string;
      grabOffsetMs: number;
      moved: boolean;
      desiredStart: number;
      bundle: DragPlanBundle | null;
    }
  | {
      kind: 'edge';
      cueId: string;
      edge: 'start' | 'end';
      candidate: number;
      valid: boolean;
      error?: string;
    };

const TICK_STEP = 500;

export function Timeline({
  doc,
  cues,
  readOnlyTiming = false,
  timeMs,
  visibleId,
  selectedId,
  durationMs,
  onSelect,
  onSeek,
  onRequestDragPreview,
  onTimeEdit,
  onToast,
}: TimelineProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  const duration = durationMs > 0 ? durationMs : doc.media?.durationMs ?? 0;
  const scale = duration > 0 && trackWidth > 0 ? trackWidth / duration : 0;

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setTrackWidth(entries[0].contentRect.width));
    ro.observe(el);
    setTrackWidth(el.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, []);

  const msFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el || duration <= 0) return 0;
    const rect = el.getBoundingClientRect();
    return pointerXToMs(clientX - rect.left, rect.width, duration);
  };

  // 全局指针移动/抬起（拖动期间指针可移出轨道）
  useEffect(() => {
    if (!session) return;

    const handleMove = (e: PointerEvent) => {
      const s = sessionRef.current;
      if (!s) return;
      const ms = msFromClientX(e.clientX);

      if (s.kind === 'scrub') {
        onSeek(ms);
        return;
      }

      if (s.kind === 'move') {
        const desired = Math.round(ms - s.grabOffsetMs);
        const bundle = planDragBundle(doc.cues, s.cueId, desired, duration);
        setSession({ ...s, moved: s.moved || Math.abs(desired - (doc.cues.find((c) => c.id === s.cueId)?.startMs ?? desired)) > 0, desiredStart: desired, bundle });
        return;
      }

      if (s.kind === 'edge') {
        const cue = doc.cues.find((c) => c.id === s.cueId);
        if (!cue) return;
        const patch = s.edge === 'start' ? { startMs: ms } : { endMs: ms };
        // 本地预校验（不提交）
        const candidate: Cue = { ...cue, ...patch };
        let error: string | undefined;
        if (!Number.isInteger(patch.startMs ?? patch.endMs ?? ms)) error = '必须是整数毫秒';
        else if (candidate.startMs < 0) error = '入点不能为负';
        else if (candidate.endMs <= candidate.startMs) error = '出点必须大于入点';
        else if (duration > 0 && candidate.endMs > duration) error = `超出媒体末端 ${duration}ms`;
        else {
          const overlap = doc.cues.some((o) => o.id !== cue.id && candidate.startMs < o.endMs && o.startMs < candidate.endMs);
          if (overlap) error = '与其他字幕重叠';
        }
        setSession({ ...s, candidate: ms, valid: !error, error });
      }
    };

    const handleUp = () => {
      const s = sessionRef.current;
      if (!s) {
        setSession(null);
        return;
      }
      if (s.kind === 'scrub') {
        setSession(null);
        return;
      }
      if (s.kind === 'move') {
        if (s.moved && s.bundle) {
          // 完整预演交给确认对话框；不在此处静默提交
          onRequestDragPreview(s.bundle);
        } else {
          // 视为点击：选中并跳到该句入点
          onSelect(s.cueId, true);
        }
        setSession(null);
        return;
      }
      if (s.kind === 'edge') {
        if (s.valid) {
          const patch = s.edge === 'start' ? { startMs: s.candidate } : { endMs: s.candidate };
          const err = onTimeEdit(s.cueId, patch);
          if (err) onToast(err, 'error');
          else onToast(`已${s.edge === 'start' ? '调整入点' : '调整出点'}：${s.candidate}ms`, 'success');
        } else if (s.error) {
          onToast(`入出点调整已取消：${s.error}`, 'error');
        }
        setSession(null);
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [session, doc.cues, duration, onSeek, onRequestDragPreview, onTimeEdit, onToast, onSelect]);

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (duration <= 0) {
      onToast('请先载入视频或生成测试画面', 'info');
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    const ms = msFromClientX(e.clientX);
    onSeek(ms);
    setSession({ kind: 'scrub' });
  };

  const handleBlockPointerDown = (e: React.PointerEvent<HTMLDivElement>, cue: Cue) => {
    if (readOnlyTiming) {
      e.stopPropagation();
      onToast('校准轨为只读显示：拖动/入出点请先撤销采用或切换回原轨', 'info');
      return;
    }
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const ms = msFromClientX(e.clientX);
    const grabOffsetMs = ms - cue.startMs;
    setSession({ kind: 'move', cueId: cue.id, grabOffsetMs, moved: false, desiredStart: cue.startMs, bundle: null });
    onSelect(cue.id, false);
  };

  const handleEdgePointerDown = (e: React.PointerEvent<HTMLDivElement>, cue: Cue, edge: 'start' | 'end') => {
    if (readOnlyTiming) {
      e.stopPropagation();
      onToast('校准轨为只读显示：入出点请先撤销采用或切换回原轨', 'info');
      return;
    }
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    setSession({ kind: 'edge', cueId: cue.id, edge, candidate: edge === 'start' ? cue.startMs : cue.endMs, valid: true });
  };

  const xOf = (ms: number) => ms * scale;
  const playheadX = xOf(timeMs);

  // 拖动中的夹紧预演幽灵块
  const ghostPlan = session?.kind === 'move' ? session.bundle?.clamp ?? null : null;
  const ghostById = new Map<string, { start: number; end: number }>();
  ghostPlan?.resultCues.forEach((c) => ghostById.set(c.id, { start: c.startMs, end: c.endMs }));

  const ticks: number[] = [];
  if (duration > 0) for (let ms = 0; ms <= duration; ms += TICK_STEP) ticks.push(ms);

  return (
    <div className="timeline" data-testid="timeline">
      <div className="ruler" aria-hidden="true">
        {ticks.map((ms) => (
          <div key={ms} className={`ruler-tick ${ms % 1000 === 0 ? 'major' : ''}`} style={{ left: xOf(ms) }}>
            {ms % 1000 === 0 && <span className="ruler-label">{ms / 1000}s</span>}
          </div>
        ))}
      </div>

      <div
        className="track"
        ref={trackRef}
        data-testid="track"
        onPointerDown={handleTrackPointerDown}
        role="slider"
        aria-label="时间轴（点击或拖动跳转）"
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={timeMs}
      >
        {/* 已确认字幕块 */}
        {cues.map((cue) => {
          const isSelected = cue.id === selectedId;
          const isActive = cue.id === visibleId;
          let left = xOf(cue.startMs);
          let width = Math.max(4, xOf(cue.endMs) - xOf(cue.startMs));
          let edgeInvalid = false;
          if (session?.kind === 'edge' && session.cueId === cue.id) {
            if (session.edge === 'start') {
              left = xOf(Math.min(session.candidate, cue.endMs - 1));
              width = Math.max(4, xOf(cue.endMs) - left);
              edgeInvalid = !session.valid;
            } else {
              width = Math.max(4, xOf(Math.max(cue.startMs + 1, session.candidate)) - left);
              edgeInvalid = !session.valid;
            }
          }
          const dimmed = session?.kind === 'move' && session.cueId === cue.id;
          return (
            <div
              key={cue.id}
              className={[
                'cue-block',
                isSelected ? 'selected' : '',
                isActive ? 'active' : '',
                edgeInvalid ? 'invalid' : '',
                dimmed ? 'dragging-source' : '',
              ].join(' ')}
              style={{ left, width }}
              data-testid="cue-block"
              data-cue-id={cue.id}
              data-start-ms={cue.startMs}
              data-end-ms={cue.endMs}
              onPointerDown={(e) => handleBlockPointerDown(e, cue)}
              title={`[${cue.startMs}, ${cue.endMs}) ${cue.text.replace(/\n/g, ' / ')}`}
            >
              <div
                className="edge-handle edge-start"
                data-testid="edge-start"
                onPointerDown={(e) => handleEdgePointerDown(e, cue, 'start')}
                title="拖动调整入点（整数毫秒）"
              />
              <div className="cue-block-label">
                <span className="cue-block-time">{cue.startMs}–{cue.endMs}</span>
                <span className="cue-block-text">{cue.text.replace(/\n/g, ' ⏎ ')}</span>
              </div>
              <div
                className="edge-handle edge-end"
                data-testid="edge-end"
                onPointerDown={(e) => handleEdgePointerDown(e, cue, 'end')}
                title="拖动调整出点（整数毫秒）"
              />
            </div>
          );
        })}

        {/* 拖动预演幽灵块（夹紧策略结果；确认对话框可切换联动） */}
        {ghostPlan &&
          ghostPlan.changes.map((ch) => {
            const g = ghostById.get(ch.cueId)!;
            return (
              <div
                key={`ghost-${ch.cueId}`}
                className="cue-block ghost"
                style={{ left: xOf(g.start), width: Math.max(4, xOf(g.end) - xOf(g.start)) }}
                data-testid="ghost-block"
                data-cue-id={ch.cueId}
              >
                <div className="cue-block-label">
                  <span className="cue-block-time">{g.start}–{g.end}</span>
                  <span className="cue-block-text">预演 · {ch.deltaMs >= 0 ? `+${ch.deltaMs}` : ch.deltaMs}ms</span>
                </div>
              </div>
            );
          })}

        {/* 播放头 */}
        <div className="playhead" style={{ left: playheadX }} data-testid="playhead">
          <div className="playhead-handle" />
        </div>

        {duration <= 0 && <div className="track-empty">载入媒体后显示时间轴</div>}
      </div>

      {session?.kind === 'move' && (
        <div className="drag-hint" data-testid="drag-hint">
          指针目标 {session.desiredStart}ms · 松开后查看完整预演并确认（整句仅向后移动，时长不变）
        </div>
      )}
      {session?.kind === 'edge' && (
        <div className={`drag-hint ${session.valid ? '' : 'error'}`} data-testid="edge-hint">
          {session.edge === 'start' ? '入点' : '出点'} = {session.candidate}ms
          {session.valid ? ' · 松开提交' : ` · ${session.error ?? '不合法'}`}
        </div>
      )}
    </div>
  );
}
