/**
 * 整句拖动的冲突规划（纯函数）。
 *
 * 题目给出两种冲突策略，本应用「选定夹紧策略为默认提交路径」，
 * 但两种策略都在这里完整实现并被单元测试固定规范样例数值；
 * 预览对话框允许用户显式切换到联动策略。无论哪种，都先产出
 * 完整预演（所有受影响句 + 位移），用户确认后才由 store 原子提交。
 *
 * 不变量：
 *  - 整句拖动只向后（时间增大）移动；想前移请用入出点编辑。
 *  - 保持被拖句持续时间不变。
 *  - 结果区间非负、end>start、互不重叠、相邻端点允许。
 *  - 目标（指针原始意图）超出媒体末端 → 整次拒绝，不截短、不删句。
 */
import type { Cue, Ms } from './types';
import { sortCuesByStart, validateTrack } from './time';

export type DragStrategy = 'clamp' | 'cascade';

export interface DragChange {
  cueId: string;
  textPreview: string;
  oldStartMs: Ms;
  oldEndMs: Ms;
  newStartMs: Ms;
  newEndMs: Ms;
  /** newStart - oldStart（毫秒，向后为正） */
  deltaMs: Ms;
  /** 是否实际发生移动 */
  moved: boolean;
  /** 在联动链中是否为被拖动的选句本身 */
  isSelected: boolean;
}

export interface DragPlan {
  strategy: DragStrategy;
  cueId: string;
  /** 指针给出的原始目标起点（未夹取），整数毫秒 */
  desiredStartMs: Ms;
  /** 经「只向后」约束后的意图起点 */
  effectiveDesiredStartMs: Ms;
  durationMs: Ms;
  /** 全部受影响句（按结果时间升序），未变化的句不出现在这里 */
  changes: DragChange[];
  /** 应用计划后的完整 cue 列表（引用未变化对象），供原子提交与校验 */
  resultCues: Cue[];
  rejected: boolean;
  reason?: string;
}

export interface DragPlanBundle {
  cueId: string;
  desiredStartMs: Ms;
  mediaDurationMs: Ms;
  clamp: DragPlan;
  cascade: DragPlan;
}

function makeChange(
  cue: Cue,
  newStartMs: Ms,
  newEndMs: Ms,
  isSelected: boolean,
): DragChange {
  return {
    cueId: cue.id,
    textPreview: cue.text.replace(/\n/g, ' ⏎ ').slice(0, 24),
    oldStartMs: cue.startMs,
    oldEndMs: cue.endMs,
    newStartMs,
    newEndMs,
    deltaMs: newStartMs - cue.startMs,
    moved: newStartMs !== cue.startMs || newEndMs !== cue.endMs,
    isSelected,
  };
}

function rejectedPlan(
  strategy: DragStrategy,
  cue: Cue,
  desiredStartMs: Ms,
  effectiveDesiredStartMs: Ms,
  reason: string,
): DragPlan {
  return {
    strategy,
    cueId: cue.id,
    desiredStartMs,
    effectiveDesiredStartMs,
    durationMs: cue.endMs - cue.startMs,
    changes: [],
    resultCues: [],
    rejected: true,
    reason,
  };
}

/**
 * 夹紧策略（应用默认）：
 * 把选句起点夹到「原始顺序中紧邻后句」允许的最近位置
 * （newEnd <= next.start，相邻端点允许），同时受媒体末端约束；
 * 保护其他所有句的时标不变，未必到达指针目标。
 *
 * 规范样例：媒体 5000，A[0,1000) B[2000,3000)，A 拖到 2500
 *   → desired=2500，D=1000，上界 = min(5000-1000, B.start-1000=1000)=1000
 *   → A=[1000,2000)，B 不变。
 */
export function planClampDrag(
  cues: readonly Cue[],
  cueId: string,
  desiredStartMsRaw: Ms,
  mediaDurationMs: Ms,
): DragPlan {
  const ordered = sortCuesByStart(cues);
  const index = ordered.findIndex((c) => c.id === cueId);
  const selected = index >= 0 ? ordered[index] : undefined;
  if (!selected) {
    return rejectedPlan('clamp', cues[0] ?? ({} as Cue), desiredStartMsRaw, desiredStartMsRaw, '未找到被拖动的字幕');
  }
  const duration = selected.endMs - selected.startMs;
  const desired = Math.round(desiredStartMsRaw);
  // 整句拖动只向后：指针早于原起点时，意图不早于原起点
  const effectiveDesired = Math.max(desired, selected.startMs);

  // 指针原始目标若会超出媒体末端 → 整次拒绝（不夹到边缘、不截短）
  if (mediaDurationMs > 0 && effectiveDesired + duration > mediaDurationMs) {
    return rejectedPlan(
      'clamp',
      selected,
      desired,
      effectiveDesired,
      `拖动目标终点 ${effectiveDesired + duration}ms 超出媒体末端 ${mediaDurationMs}ms，整次拖动已拒绝（不会截短或删除字幕）`,
    );
  }

  const prev = index > 0 ? ordered[index - 1] : undefined;
  const next = index + 1 < ordered.length ? ordered[index + 1] : undefined;

  const lower = Math.max(selected.startMs, prev ? prev.endMs : 0);
  let upper = mediaDurationMs > 0 ? mediaDurationMs - duration : Number.POSITIVE_INFINITY;
  if (next) upper = Math.min(upper, next.startMs - duration);

  let newStart = Math.min(Math.max(effectiveDesired, lower), upper);
  if (!Number.isFinite(newStart)) newStart = effectiveDesired;
  newStart = Math.round(newStart);
  const newEnd = newStart + duration;

  const timeMap = new Map<string, { start: Ms; end: Ms }>();
  timeMap.set(selected.id, { start: newStart, end: newEnd });

  const resultCues = ordered.map((c) => {
    const t = timeMap.get(c.id);
    return t ? { ...c, startMs: t.start, endMs: t.end } : c;
  });

  // 防御性校验：夹紧结果必须合法
  const issues = validateTrack(resultCues, mediaDurationMs);
  if (issues.length > 0) {
    return rejectedPlan('clamp', selected, desired, effectiveDesired, issues.map((i) => i.message).join('；'));
  }

  const changes = [makeChange(selected, newStart, newEnd, true)].filter((c) => c.moved);
  return {
    strategy: 'clamp',
    cueId,
    desiredStartMs: desired,
    effectiveDesiredStartMs: effectiveDesired,
    durationMs: duration,
    changes,
    resultCues,
    rejected: false,
  };
}

/**
 * 联动推送策略：
 * 优先让选句到达指针目标（保持时长），然后按原始顺序遍历后续句，
 * 凡与「当前链尾」碰撞的句，依次平移到前一句结束处；未碰撞的后句保持不动
 * （顺序性保证其后的句也不会碰撞）。任一结果超出媒体末端或破坏约束 → 整次拒绝。
 *
 * 规范样例：A 拖到 2500
 *   → A=[2500,3500)；B 原 [2000,3000) 与链尾 3500 碰撞 → B=[3500,4500)。
 */
export function planCascadeDrag(
  cues: readonly Cue[],
  cueId: string,
  desiredStartMsRaw: Ms,
  mediaDurationMs: Ms,
): DragPlan {
  const ordered = sortCuesByStart(cues);
  const index = ordered.findIndex((c) => c.id === cueId);
  const selected = index >= 0 ? ordered[index] : undefined;
  if (!selected) {
    return rejectedPlan('cascade', cues[0] ?? ({} as Cue), desiredStartMsRaw, desiredStartMsRaw, '未找到被拖动的字幕');
  }
  const duration = selected.endMs - selected.startMs;
  const desired = Math.round(desiredStartMsRaw);
  const effectiveDesired = Math.max(desired, selected.startMs);

  if (mediaDurationMs > 0 && effectiveDesired + duration > mediaDurationMs) {
    return rejectedPlan(
      'cascade',
      selected,
      desired,
      effectiveDesired,
      `拖动目标终点 ${effectiveDesired + duration}ms 超出媒体末端 ${mediaDurationMs}ms，整次拖动已拒绝（不会截短或删除字幕）`,
    );
  }

  const timeMap = new Map<string, { start: Ms; end: Ms }>();
  timeMap.set(selected.id, { start: effectiveDesired, end: effectiveDesired + duration });
  let chainTail = effectiveDesired + duration;

  const affectedIds = new Set<string>([selected.id]);

  for (let j = index + 1; j < ordered.length; j += 1) {
    const c = ordered[j];
    const cDuration = c.endMs - c.startMs;
    if (c.startMs < chainTail) {
      // 碰撞：推到前句结束处
      const ns = chainTail;
      const ne = ns + cDuration;
      timeMap.set(c.id, { start: ns, end: ne });
      affectedIds.add(c.id);
      chainTail = ne;
    } else {
      // 未碰撞：本句及之后均保持不动
      break;
    }
  }

  const resultCues = ordered.map((c) => {
    const t = timeMap.get(c.id);
    return t ? { ...c, startMs: t.start, endMs: t.end } : c;
  });

  const issues = validateTrack(resultCues, mediaDurationMs);
  if (issues.length > 0) {
    return rejectedPlan('cascade', selected, desired, effectiveDesired, issues.map((i) => i.message).join('；'));
  }

  const changes: DragChange[] = [];
  for (const c of ordered) {
    const t = timeMap.get(c.id);
    if (!t) continue;
    const change = makeChange(c, t.start, t.end, c.id === selected.id);
    if (change.moved) changes.push(change);
  }
  // 按结果时间排序展示
  changes.sort((a, b) => a.newStartMs - b.newStartMs || (a.isSelected ? -1 : 1));

  return {
    strategy: 'cascade',
    cueId,
    desiredStartMs: desired,
    effectiveDesiredStartMs: effectiveDesired,
    durationMs: duration,
    changes,
    resultCues,
    rejected: false,
  };
}

/** 一次拖动同时预演两路，供预览对话框对比与切换。 */
export function planDragBundle(
  cues: readonly Cue[],
  cueId: string,
  desiredStartMs: Ms,
  mediaDurationMs: Ms,
): DragPlanBundle {
  return {
    cueId,
    desiredStartMs: Math.round(desiredStartMs),
    mediaDurationMs,
    clamp: planClampDrag(cues, cueId, desiredStartMs, mediaDurationMs),
    cascade: planCascadeDrag(cues, cueId, desiredStartMs, mediaDurationMs),
  };
}

/** 提交前最后一道防御：计划必须可应用且合法。 */
export function assertPlanCommittable(plan: DragPlan, mediaDurationMs: Ms): void {
  if (plan.rejected) throw new Error(plan.reason ?? '拖动计划已被拒绝');
  if (plan.resultCues.length === 0) throw new Error('拖动计划缺少结果字幕');
  const issues = validateTrack(plan.resultCues, mediaDurationMs);
  if (issues.length > 0) throw new Error(issues.map((i) => i.message).join('；'));
}
