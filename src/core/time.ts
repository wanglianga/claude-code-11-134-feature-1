/** 媒体时间与字幕可见性的唯一权威规则。 */
import type { Cue, Ms } from './types';

/**
 * 媒体时间 = 播放器实际 currentTime 乘 1000 后向下取整。
 * 严格按题目要求实现，不做 epsilon 修正、不用墙钟推算。
 */
export function floorCurrentTimeMs(currentTimeSeconds: number): Ms {
  if (!Number.isFinite(currentTimeSeconds) || currentTimeSeconds < 0) return 0;
  return Math.floor(currentTimeSeconds * 1000);
}

/** 仅显示满足 start <= t < end 的字幕（恰到出点即消失）。 */
export function isCueVisibleAt(cue: Pick<Cue, 'startMs' | 'endMs'>, tMs: Ms): boolean {
  return cue.startMs <= tMs && tMs < cue.endMs;
}

/** 返回当前时刻应显示的字幕（单轨无重叠时至多一条）。 */
export function visibleCueAt(cues: readonly Cue[], tMs: Ms): Cue | null {
  for (const cue of cues) {
    if (isCueVisibleAt(cue, tMs)) return cue;
  }
  return null;
}

export function sortCuesByStart(cues: readonly Cue[]): Cue[] {
  return [...cues].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id));
}

export interface TimeIssue {
  code:
    | 'not-integer'
    | 'negative-start'
    | 'end-not-greater'
    | 'beyond-media'
    | 'overlap';
  message: string;
  cueId?: string;
}

/** 校验单条字幕的时间区间（与除 excludeId 外的其他句比较）。 */
export function validateCueInterval(
  candidate: Pick<Cue, 'id' | 'startMs' | 'endMs'>,
  others: readonly Cue[],
  mediaDurationMs: Ms,
): TimeIssue[] {
  const issues: TimeIssue[] = [];
  const { startMs, endMs } = candidate;

  if (!Number.isInteger(startMs) || !Number.isInteger(endMs)) {
    issues.push({ code: 'not-integer', message: '入点与出点必须是整数毫秒', cueId: candidate.id });
    return issues; // 后续比较无意义
  }
  if (startMs < 0) {
    issues.push({ code: 'negative-start', message: '入点不能为负', cueId: candidate.id });
  }
  if (endMs <= startMs) {
    issues.push({ code: 'end-not-greater', message: '出点必须严格大于入点', cueId: candidate.id });
  }
  if (mediaDurationMs > 0 && endMs > mediaDurationMs) {
    issues.push({
      code: 'beyond-media',
      message: `出点 ${endMs}ms 超出媒体末端 ${mediaDurationMs}ms`,
      cueId: candidate.id,
    });
  }
  for (const other of others) {
    if (other.id === candidate.id) continue;
    // 半开区间不重叠：允许相邻端点（other.end === start 或 end === other.start）
    const overlap = startMs < other.endMs && other.startMs < endMs;
    if (overlap) {
      issues.push({
        code: 'overlap',
        message: `与字幕「${other.text.slice(0, 12) || other.id}」[${other.startMs},${other.endMs}) 重叠`,
        cueId: candidate.id,
      });
    }
  }
  return issues;
}

/** 整条轨的完整性校验（导出/提交前防御性调用）。 */
export function validateTrack(cues: readonly Cue[], mediaDurationMs: Ms): TimeIssue[] {
  const issues: TimeIssue[] = [];
  const sorted = sortCuesByStart(cues);
  for (const cue of sorted) {
    issues.push(...validateCueInterval(cue, sorted, mediaDurationMs));
  }
  // 重复 id 检查
  const ids = new Set<string>();
  for (const cue of cues) {
    if (ids.has(cue.id)) {
      issues.push({ code: 'overlap', message: `存在重复字幕 id：${cue.id}`, cueId: cue.id });
    }
    ids.add(cue.id);
  }
  return issues;
}

/** 把秒级指针位置换算为整数毫秒（夹紧到 [0, duration]）。 */
export function pointerXToMs(x: number, widthPx: number, durationMs: Ms): Ms {
  if (widthPx <= 0 || durationMs <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, x / widthPx));
  return Math.round(ratio * durationMs);
}

export function formatMs(ms: Ms): string {
  const clamped = Math.max(0, Math.round(ms));
  const m = Math.floor(clamped / 60000);
  const s = Math.floor((clamped % 60000) / 1000);
  const milli = clamped % 1000;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(milli).padStart(3, '0')}`;
}
