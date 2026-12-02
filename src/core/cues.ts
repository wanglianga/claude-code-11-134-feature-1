/** 字幕结构编辑：整数毫秒入出点、字素边界拆分、相邻合并、删除。 */
import type { Cue, Ms, ProjectDoc } from './types';
import { sortCuesByStart, validateCueInterval } from './time';
import { segmentGraphemes, splitTextAtGrapheme } from './grapheme';
import { uid } from './uid';

export interface OpResult {
  ok: boolean;
  cues?: Cue[];
  error?: string;
}

/** 修改单条字幕的入/出点（整数毫秒），并做完整约束校验。 */
export function editCueTimes(
  cues: readonly Cue[],
  cueId: string,
  patch: { startMs?: Ms; endMs?: Ms },
  mediaDurationMs: Ms,
): OpResult {
  const target = cues.find((c) => c.id === cueId);
  if (!target) return { ok: false, error: '未找到要编辑的字幕' };
  const candidate: Cue = {
    ...target,
    startMs: patch.startMs ?? target.startMs,
    endMs: patch.endMs ?? target.endMs,
  };
  const issues = validateCueInterval(candidate, cues, mediaDurationMs);
  if (issues.length > 0) return { ok: false, error: issues[0].message };
  return {
    ok: true,
    cues: cues.map((c) => (c.id === cueId ? candidate : c)),
  };
}

export interface SplitRequest {
  cueId: string;
  /** 严格内部整数毫秒：start < splitMs < end */
  splitMs: Ms;
  /** 严格内部字素边界：0 < graphemeIndex < graphemeCount */
  graphemeIndex: number;
}

/**
 * 拆分一句为两句：
 *  - 时间在严格内部时刻切开 [start,split) / [split,end)；
 *  - 文本在严格内部字素边界切开，组合字符不被拆开；
 *  - 两个子句都保留来源关系（parentId/rootId）。
 */
export function splitCue(cues: readonly Cue[], req: SplitRequest): OpResult & { children?: [Cue, Cue] } {
  const cue = cues.find((c) => c.id === req.cueId);
  if (!cue) return { ok: false, error: '未找到要拆分的字幕' };

  if (!Number.isInteger(req.splitMs)) return { ok: false, error: '拆分时刻必须是整数毫秒' };
  if (!(cue.startMs < req.splitMs && req.splitMs < cue.endMs)) {
    return { ok: false, error: `拆分时刻必须严格位于 ${cue.startMs}ms 与 ${cue.endMs}ms 之间` };
  }
  const parts = splitTextAtGrapheme(cue.text, req.graphemeIndex);
  if (!parts) {
    const n = segmentGraphemes(cue.text).length;
    return { ok: false, error: `拆分位置必须是严格内部的字素边界（可选 1..${Math.max(0, n - 1)}）` };
  }

  const rootId = cue.source.kind === 'split' ? cue.source.rootId : cue.id;
  const source = {
    kind: 'split' as const,
    parentId: cue.id,
    rootId,
    splitTimeMs: req.splitMs,
    graphemeIndex: req.graphemeIndex,
  };

  const left: Cue = {
    id: uid('cue'),
    startMs: cue.startMs,
    endMs: req.splitMs,
    text: parts.left,
    source,
  };
  const right: Cue = {
    id: uid('cue'),
    startMs: req.splitMs,
    endMs: cue.endMs,
    text: parts.right,
    source,
  };

  const next = cues.flatMap((c) => (c.id === cue.id ? [left, right] : [c]));
  return { ok: true, cues: sortCuesByStart(next), children: [left, right] };
}

/** 判断两句是否为时间相邻（前句出点 === 后句入点，且轨道中连续）。 */
export function findMergePair(cues: readonly Cue[], cueId: string): { earlier: Cue; later: Cue } | null {
  const ordered = sortCuesByStart(cues);
  const idx = ordered.findIndex((c) => c.id === cueId);
  if (idx < 0) return null;
  const cur = ordered[idx];
  // 优先与时间上紧随其后的句合并
  const next = ordered[idx + 1];
  if (next && cur.endMs === next.startMs) return { earlier: cur, later: next };
  const prev = ordered[idx - 1];
  if (prev && prev.endMs === cur.startMs) return { earlier: prev, later: cur };
  return null;
}

/**
 * 合并：只接受时间相邻（端点严格相等且轨道连续）的两句，
 * 以 '\n' 连接两段「原文」（不是断行后的显示行）。
 */
export function mergeCues(cues: readonly Cue[], earlierId: string, laterId: string): OpResult {
  if (earlierId === laterId) return { ok: false, error: '不能合并同一句' };
  const ordered = sortCuesByStart(cues);
  const ei = ordered.findIndex((c) => c.id === earlierId);
  const li = ordered.findIndex((c) => c.id === laterId);
  if (ei < 0 || li < 0) return { ok: false, error: '未找到要合并的字幕' };
  const [a, b] = ei < li ? [ordered[ei], ordered[li]] : [ordered[li], ordered[ei]];
  // 必须在排序后连续
  const ai = ordered.indexOf(a);
  const bi = ordered.indexOf(b);
  if (Math.abs(ai - bi) !== 1) {
    return { ok: false, error: '只能合并轨道中相邻的两句（中间不能有其他字幕）' };
  }
  if (a.endMs !== b.startMs) {
    return {
      ok: false,
      error: `只能合并时间相邻句（前句出点 ${a.endMs}ms 必须等于后句入点 ${b.startMs}ms）`,
    };
  }

  const merged: Cue = {
    id: uid('cue'),
    startMs: a.startMs,
    endMs: b.endMs,
    text: `${a.text}\n${b.text}`,
    source: { kind: 'merge', childIds: [a.id, b.id] },
  };
  const next = cues.filter((c) => c.id !== a.id && c.id !== b.id).concat(merged);
  return { ok: true, cues: sortCuesByStart(next) };
}

/** 删除一条字幕（可撤销）。 */
export function deleteCue(cues: readonly Cue[], cueId: string): OpResult {
  if (!cues.some((c) => c.id === cueId)) return { ok: false, error: '未找到要删除的字幕' };
  return { ok: true, cues: cues.filter((c) => c.id !== cueId) };
}

/** 新建一条空字幕（默认放在当前播放时刻附近，由 UI 给出合法时间）。 */
export function createCueAt(tMs: Ms, mediaDurationMs: Ms): Cue {
  const start = Math.max(0, Math.min(Math.round(tMs), Math.max(0, mediaDurationMs - 1000)));
  const end = Math.min(mediaDurationMs > 0 ? mediaDurationMs : start + 1000, start + 1000);
  return {
    id: uid('cue'),
    startMs: start,
    endMs: Math.max(start + 1, end),
    text: '',
    source: { kind: 'original' },
  };
}

/** 给文档打上一个新的已确认修订号。 */
export function bumpRevision(doc: ProjectDoc, patch: Partial<ProjectDoc>): ProjectDoc {
  return { ...doc, ...patch, revision: doc.revision + 1, updatedAt: Date.now() };
}
