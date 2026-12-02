/**
 * 片段级同步校准（源字幕时间 → 当前媒体时间）。
 *
 * 背景：字幕来自另一个剪辑版本，开头对齐、后半段逐渐漂移。
 * 只给整轨加同一个常数无法修正，因此提供「成对整数毫秒锚点」的分段线性映射：
 *
 *  - 锚点 (sourceMs → targetMs)：源时刻与目标时刻都严格递增；
 *  - 落在一对锚点之间时，按线性比例映射 target = tL + (s - sL) * (tR - tL) / (sR - sL)；
 *  - 结果先保留有理数（分子/分母），发布时再「非负四舍五入、中点进 1」；
 *  - 锚范围之外**不外推**：相关字幕标「待校准」并禁止发布；
 *  - 起止点各自映射，再检查正时长与同轨不重叠；取整后变零长或相撞只「定位报告」，不静默挤开；
 *  - 支持逐段求逆（媒体 → 源），并预建锚段 + 源/目标双侧时间索引（二分查找），
 *    长片反复跳到末端也不会逐句线性扫描；
 *  - 每条映射结果都保留「所用锚段」。
 *
 * 所有时间均为整数毫秒；映射内部用有理数避免浮点误差。
 */
import type { Cue, MediaInfo, Ms, ProjectDoc } from './types';

/** 有理数 num/den，den 恒 > 0；用于在取整前精确保留映射结果。 */
export interface Rational {
  num: number;
  den: number;
}

/** 一对同步锚点：源字幕时刻 → 当前媒体时刻，单位整数毫秒。 */
export interface SyncAnchor {
  /** 稳定 id：改中间锚时据此原地更新，不改变锚段序号语义 */
  id: string;
  sourceMs: Ms;
  targetMs: Ms;
}

/** 一段锚区间 [left, right]（含两端点）。 */
export interface SyncSegment {
  index: number;
  leftId: string;
  rightId: string;
  sourceStartMs: Ms;
  sourceEndMs: Ms;
  targetStartMs: Ms;
  targetEndMs: Ms;
  sourceSpanMs: Ms;
  targetSpanMs: Ms;
}

/** 预建索引：同时服务「源 → 媒体」与「媒体 → 源」两个方向。 */
export interface SyncIndex {
  anchors: SyncAnchor[];
  /** 源时刻升序数组（二分用） */
  sourceTimes: Ms[];
  /** 目标时刻升序数组（二分用） */
  targetTimes: Ms[];
  segments: SyncSegment[];
  valid: boolean;
  errors: string[];
}

export type MapFailReason = 'no-anchors' | 'invalid' | 'before-range' | 'after-range';

/** 单点在某个方向上的映射结果；failure 时只带 reason。 */
export interface PointMapping {
  ok: boolean;
  reason?: MapFailReason;
  /** 取整前有理数（正向为媒体时刻，逆向为源时刻） */
  rational?: Rational;
  /** 非负四舍五入、中点进 1 后的整数时刻 */
  roundedMs?: number;
  /** 实际使用的锚段（保留映射来源） */
  segment?: SyncSegment;
  /** 恰落在某个锚点上 */
  atAnchor?: boolean;
}

/** 查询「某时刻落在哪个锚段」的结果（便于源句/媒体互相定位）。 */
export interface SegmentLocation {
  before: boolean;
  after: boolean;
  atAnchor: boolean;
  anchorIndex: number;
  segment: SyncSegment | null;
}

/** 每句的校准映射（起止各自映射，保留所用锚段）。 */
export interface CueSyncMapping {
  cueId: string;
  /** calibrated：起止都在锚范围内；uncalibrated：至少一个端点越界，标待校准 */
  status: 'calibrated' | 'uncalibrated';
  startRational?: Rational;
  endRational?: Rational;
  mappedStartMs?: Ms;
  mappedEndMs?: Ms;
  startSegment?: SyncSegment;
  endSegment?: SyncSegment;
  issues: SyncIssue[];
}

export type SyncIssueCode =
  | 'out-of-range'
  | 'zero-length'
  | 'collision'
  | 'beyond-media'
  | 'duplicate-source'
  | 'duplicate-target'
  | 'not-increasing'
  | 'not-integer'
  | 'few-anchors';

export interface SyncIssue {
  code: SyncIssueCode;
  message: string;
  cueId?: string;
  cueIds?: string[];
  edge?: 'start' | 'end';
}

/** 整轨校准结果。 */
export interface TrackSyncResolution {
  anchors: SyncAnchor[];
  index: SyncIndex;
  /** ok：锚点合法；invalid：锚点结构非法（不能用于任何映射） */
  status: 'ok' | 'invalid';
  pointMappings: Record<string, CueSyncMapping>;
  /** 起止都在范围内、已取整后的可发布轨（未校准句保留原时标并另行标注） */
  calibratedCues: Cue[];
  uncalibratedCueIds: string[];
  /** 所有阻断发布的问题（越界、零长、相撞、超媒体、锚点非法） */
  issues: SyncIssue[];
  /** 是否可以按校准结果发布 */
  publishable: boolean;
}

/** 工程级同步视图：把校准版本（含媒体版本）和当前媒体对齐后的结论。 */
export type SyncViewStatus = 'none' | 'unadopted' | 'stale' | 'invalid' | 'ok';

export interface ProjectSyncView {
  status: SyncViewStatus;
  message?: string;
  /** 仅在 status==='ok' 时给出整轨结果 */
  resolution: TrackSyncResolution | null;
  /** 高亮/画布/导出应使用的轨：校准可用时映射后，否则退回原轨 */
  activeCues: Cue[];
  mediaVersion: string;
}

/** 媒体身份：换版（重新导入/重新生成到不同 Blob）即变化。 */
export function mediaVersionOf(media: MediaInfo | null | undefined): string {
  if (!media) return '__none__';
  const key = media.blobKey ?? '';
  const name = media.name ?? '';
  return `${key}|${name}`;
}

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) {
    const t = b;
    b = a % b;
    a = t;
  }
  return a || 1;
}

/** 约简为最简有理数（den>0），便于稳定比较与展示；不改变数值。 */
export function reduceRational(r: Rational): Rational {
  if (r.den <= 0) return r;
  const g = gcd(r.num, r.den);
  return g > 1 ? { num: r.num / g, den: r.den / g } : r;
}

function isInt(n: number): boolean {
  return Number.isInteger(n);
}

/**
 * 非负有理数四舍五入、中点进 1（half-up）。
 * 精确整数运算：商 + 余数判断，避免浮点误差；要求 num>=0、den>0。
 */
export function roundRationalHalfUp(r: Rational): number {
  if (!isInt(r.num) || !isInt(r.den) || r.den <= 0 || r.num < 0) {
    throw new Error(`非法有理数 ${r.num}/${r.den}`);
  }
  const q = Math.floor(r.num / r.den);
  const rem = r.num - q * r.den;
  return rem * 2 >= r.den ? q + 1 : q;
}

/** 有理数的近似数值（仅用于展示，不用于发布取整）。 */
export function rationalValue(r: Rational): number {
  return r.num / r.den;
}

/**
 * 校验锚点：源与目标都严格递增、整数、非负；源/目标不得重复。
 * 返回人类可读的错误列表（空数组表示合法）。
 */
export function validateAnchors(anchors: readonly SyncAnchor[]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const a of anchors) {
    if (ids.has(a.id)) errors.push(`锚点 id 重复：${a.id}`);
    ids.add(a.id);
    if (!isInt(a.sourceMs) || !isInt(a.targetMs)) {
      errors.push(`锚点 ${a.id} 的源/目标时刻必须是整数毫秒`);
    }
    if (a.sourceMs < 0 || a.targetMs < 0) {
      errors.push(`锚点 ${a.id} 的时刻不能为负（源 ${a.sourceMs}ms，目标 ${a.targetMs}ms）`);
    }
  }
  if (anchors.length === 0) return errors;
  if (anchors.length < 2) {
    errors.push('至少需要 2 个锚点才能形成可映射区间');
    return errors;
  }
  // 已按源升序存储；这里再按源排序后检查两维严格递增
  const sorted = [...anchors].sort((a, b) => a.sourceMs - b.sourceMs);
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    if (cur.sourceMs === prev.sourceMs) {
      errors.push(`源锚点重复（严格递增要求）：${prev.sourceMs}ms 出现不止一次`);
    } else if (cur.sourceMs < prev.sourceMs) {
      errors.push(`源锚点必须严格递增：${prev.sourceMs}ms 之后不能是 ${cur.sourceMs}ms`);
    }
    if (cur.targetMs === prev.targetMs) {
      errors.push(`目标锚点重复（严格递增要求）：${prev.targetMs}ms 出现不止一次`);
    } else if (cur.targetMs < prev.targetMs) {
      errors.push(`目标锚点必须严格递增：${prev.targetMs}ms 之后不能是 ${cur.targetMs}ms`);
    }
  }
  return errors;
}

/** 预建锚段 + 源/目标双侧时间索引（二分查找用）。 */
export function buildSyncIndex(rawAnchors: readonly SyncAnchor[]): SyncIndex {
  const errors = validateAnchors(rawAnchors);
  const anchors = [...rawAnchors].sort((a, b) => a.sourceMs - b.sourceMs);
  const sourceTimes = anchors.map((a) => a.sourceMs);
  const targetTimes = anchors.map((a) => a.targetMs);
  const segments: SyncSegment[] = [];
  if (errors.length === 0) {
    for (let i = 0; i + 1 < anchors.length; i += 1) {
      const l = anchors[i];
      const r = anchors[i + 1];
      segments.push({
        index: i,
        leftId: l.id,
        rightId: r.id,
        sourceStartMs: l.sourceMs,
        sourceEndMs: r.sourceMs,
        targetStartMs: l.targetMs,
        targetEndMs: r.targetMs,
        sourceSpanMs: r.sourceMs - l.sourceMs,
        targetSpanMs: r.targetMs - l.targetMs,
      });
    }
  }
  return { anchors, sourceTimes, targetTimes, segments, valid: errors.length === 0, errors };
}

/** 返回最大的 i 使 arr[i] <= value；无则 -1。O(log n)。 */
function largestIndexLE(arr: readonly number[], value: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= value) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/** 定位源时刻所在锚段（双向定位的「源侧」入口）。 */
export function locateSourceSegment(index: SyncIndex, sourceMs: Ms): SegmentLocation {
  if (!index.valid || index.anchors.length < 2 || !isInt(sourceMs)) {
    return { before: false, after: false, atAnchor: false, anchorIndex: -1, segment: null };
  }
  if (sourceMs < index.sourceTimes[0]) {
    return { before: true, after: false, atAnchor: false, anchorIndex: -1, segment: null };
  }
  const last = index.sourceTimes.length - 1;
  if (sourceMs > index.sourceTimes[last]) {
    return { before: false, after: true, atAnchor: false, anchorIndex: -1, segment: null };
  }
  const i = largestIndexLE(index.sourceTimes, sourceMs);
  const atAnchor = index.sourceTimes[i] === sourceMs;
  if (atAnchor) {
    const seg = index.segments[Math.min(i, index.segments.length - 1)] ?? null;
    return { before: false, after: false, atAnchor: true, anchorIndex: i, segment: seg };
  }
  // 此时 i 必然 <= segments.length-1
  return { before: false, after: false, atAnchor: false, anchorIndex: i, segment: index.segments[i] ?? null };
}

/** 定位媒体时刻所在锚段（双向定位的「媒体侧」入口）。 */
export function locateTargetSegment(index: SyncIndex, targetMs: Ms): SegmentLocation {
  if (!index.valid || index.anchors.length < 2 || !isInt(targetMs)) {
    return { before: false, after: false, atAnchor: false, anchorIndex: -1, segment: null };
  }
  if (targetMs < index.targetTimes[0]) {
    return { before: true, after: false, atAnchor: false, anchorIndex: -1, segment: null };
  }
  const last = index.targetTimes.length - 1;
  if (targetMs > index.targetTimes[last]) {
    return { before: false, after: true, atAnchor: false, anchorIndex: -1, segment: null };
  }
  const i = largestIndexLE(index.targetTimes, targetMs);
  const atAnchor = index.targetTimes[i] === targetMs;
  if (atAnchor) {
    const seg = index.segments[Math.min(i, index.segments.length - 1)] ?? null;
    return { before: false, after: false, atAnchor: true, anchorIndex: i, segment: seg };
  }
  return { before: false, after: false, atAnchor: false, anchorIndex: i, segment: index.segments[i] ?? null };
}

/**
 * 源时刻 → 媒体时刻。锚范围之外严格拒绝（不外推）。
 * 结果是有理数（绝对媒体时刻），调用方可在发布前统一 half-up 取整。
 */
export function mapSourceToTarget(index: SyncIndex, sourceMs: Ms): PointMapping {
  if (!isInt(sourceMs)) return { ok: false, reason: 'invalid' };
  if (index.anchors.length < 2) return { ok: false, reason: 'no-anchors' };
  if (!index.valid) return { ok: false, reason: 'invalid' };
  if (sourceMs < index.sourceTimes[0]) return { ok: false, reason: 'before-range' };
  const last = index.sourceTimes.length - 1;
  if (sourceMs > index.sourceTimes[last]) return { ok: false, reason: 'after-range' };

  const i = largestIndexLE(index.sourceTimes, sourceMs);
  const atAnchor = index.sourceTimes[i] === sourceMs;
  if (atAnchor) {
    const target = index.targetTimes[i];
    const seg = index.segments[Math.min(i, index.segments.length - 1)] ?? undefined;
    return { ok: true, rational: { num: target, den: 1 }, roundedMs: target, segment: seg, atAnchor: true };
  }
  const seg = index.segments[i];
  const dx = sourceMs - seg.sourceStartMs;
  const num = seg.targetStartMs * seg.sourceSpanMs + dx * seg.targetSpanMs;
  const den = seg.sourceSpanMs;
  const rational = reduceRational({ num, den });
  return { ok: true, rational, roundedMs: roundRationalHalfUp(rational), segment: seg, atAnchor: false };
}

/** 媒体时刻 → 源时刻（逐段求逆；区间内同样按线性比例反算）。 */
export function mapTargetToSource(index: SyncIndex, targetMs: Ms): PointMapping {
  if (!isInt(targetMs)) return { ok: false, reason: 'invalid' };
  if (index.anchors.length < 2) return { ok: false, reason: 'no-anchors' };
  if (!index.valid) return { ok: false, reason: 'invalid' };
  if (targetMs < index.targetTimes[0]) return { ok: false, reason: 'before-range' };
  const last = index.targetTimes.length - 1;
  if (targetMs > index.targetTimes[last]) return { ok: false, reason: 'after-range' };

  const i = largestIndexLE(index.targetTimes, targetMs);
  const atAnchor = index.targetTimes[i] === targetMs;
  if (atAnchor) {
    const source = index.sourceTimes[i];
    const seg = index.segments[Math.min(i, index.segments.length - 1)] ?? undefined;
    return { ok: true, rational: { num: source, den: 1 }, roundedMs: source, segment: seg, atAnchor: true };
  }
  const seg = index.segments[i];
  const dt = targetMs - seg.targetStartMs;
  const num = seg.sourceStartMs * seg.targetSpanMs + dt * seg.sourceSpanMs;
  const den = seg.targetSpanMs;
  const rational = reduceRational({ num, den });
  return { ok: true, rational, roundedMs: roundRationalHalfUp(rational), segment: seg, atAnchor: false };
}

/**
 * 修改/拖动中间锚点：返回候选锚点集合与重建后的双侧索引。
 * 只生成候选，不直接覆盖已采用的映射；由 UI 在「采用」时一次性提交。
 */
export function updateSyncAnchor(
  anchors: readonly SyncAnchor[],
  id: string,
  patch: Partial<Pick<SyncAnchor, 'sourceMs' | 'targetMs'>>,
): { ok: boolean; anchors: SyncAnchor[]; index: SyncIndex; errors: string[] } {
  const next = anchors.map((a) => (a.id === id ? { ...a, ...patch } : a));
  const ordered = [...next].sort((a, b) => a.sourceMs - b.sourceMs);
  const errors = validateAnchors(ordered);
  return { ok: errors.length === 0, anchors: ordered, index: buildSyncIndex(ordered), errors };
}

/** 删除一个锚点（至少保留 2 个）后重建索引。 */
export function removeSyncAnchor(
  anchors: readonly SyncAnchor[],
  id: string,
): { ok: boolean; anchors: SyncAnchor[]; index: SyncIndex; error?: string } {
  if (anchors.length <= 2) {
    return { ok: false, anchors: [...anchors], index: buildSyncIndex(anchors), error: '至少保留 2 个锚点' };
  }
  const next = anchors.filter((a) => a.id !== id);
  const index = buildSyncIndex(next);
  return { ok: index.valid, anchors: next, index, error: index.errors[0] };
}

/** 新增一对锚点：合并进集合、重排并校验严格递增；不合法则整体拒绝。 */
export function addSyncAnchor(
  anchors: readonly SyncAnchor[],
  pair: { sourceMs: Ms; targetMs: Ms; id?: string },
): { ok: boolean; anchors: SyncAnchor[]; index: SyncIndex; error?: string } {
  const id = pair.id ?? `anchor-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  const next = [...anchors, { id, sourceMs: pair.sourceMs, targetMs: pair.targetMs }].sort(
    (a, b) => a.sourceMs - b.sourceMs || a.targetMs - b.targetMs,
  );
  const index = buildSyncIndex(next);
  return { ok: index.valid, anchors: index.valid ? next : [...anchors], index, error: index.errors[0] };
}

function issue(code: SyncIssueCode, message: string, extra: Partial<SyncIssue> = {}): SyncIssue {
  return { code, message, ...extra };
}

/**
 * 整轨校准：对每句起止分别映射（保留有理数），再 half-up 取整，
 * 随后校验正时长与同轨不重叠（只定位报告，不静默挤开）。
 */
export function resolveTrackSync(
  cues: readonly Cue[],
  anchors: readonly SyncAnchor[],
  mediaDurationMs: Ms,
): TrackSyncResolution {
  const index = buildSyncIndex(anchors);
  const issues: SyncIssue[] = [];
  const pointMappings: Record<string, CueSyncMapping> = {};
  const uncalibratedCueIds: string[] = [];

  if (!index.valid) {
    for (const e of index.errors) issues.push(issue('not-increasing', e));
    return {
      anchors: index.anchors,
      index,
      status: 'invalid',
      pointMappings,
      calibratedCues: cues.slice(),
      uncalibratedCueIds: cues.map((c) => c.id),
      issues,
      publishable: false,
    };
  }

  // 逐句：起点、止点分别映射
  for (const cue of cues) {
    const cueIssues: SyncIssue[] = [];
    const s = mapSourceToTarget(index, cue.startMs);
    const e = mapSourceToTarget(index, cue.endMs);
    const mapping: CueSyncMapping = {
      cueId: cue.id,
      status: 'uncalibrated',
      issues: cueIssues,
    };
    if (!s.ok || !e.ok) {
      if (!s.ok) {
        cueIssues.push(
          issue('out-of-range', `${cue.id} 起点 ${cue.startMs}ms 落在锚范围之外（不外推，标为待校准）`, {
            cueId: cue.id,
            edge: 'start',
          }),
        );
      }
      if (!e.ok) {
        cueIssues.push(
          issue('out-of-range', `${cue.id} 止点 ${cue.endMs}ms 落在锚范围之外（不外推，标为待校准）`, {
            cueId: cue.id,
            edge: 'end',
          }),
        );
      }
      uncalibratedCueIds.push(cue.id);
      pointMappings[cue.id] = mapping;
      issues.push(...cueIssues);
      continue;
    }
    mapping.status = 'calibrated';
    mapping.startRational = s.rational;
    mapping.endRational = e.rational;
    mapping.mappedStartMs = s.roundedMs;
    mapping.mappedEndMs = e.roundedMs;
    mapping.startSegment = s.segment;
    mapping.endSegment = e.segment;

    // 起止各自映射后，检查正时长（取整后才变零长要定位）
    if ((s.roundedMs as number) >= (e.roundedMs as number)) {
      cueIssues.push(
        issue(
          'zero-length',
          `${cue.id} 起止映射并取整后变为零长/倒置：[源 ${cue.startMs}→${s.roundedMs}ms, 源 ${cue.endMs}→${e.roundedMs}ms]，不静默挤开`,
          { cueId: cue.id },
        ),
      );
    }
    // 取整后超出新媒体末端（媒体换版 / 时长收缩时可能出现）
    if (mediaDurationMs > 0 && (e.roundedMs as number) > mediaDurationMs) {
      cueIssues.push(
        issue('beyond-media', `${cue.id} 映射末端 ${e.roundedMs}ms 超出媒体末端 ${mediaDurationMs}ms`, { cueId: cue.id }),
      );
    }
    pointMappings[cue.id] = mapping;
    issues.push(...cueIssues);
  }

  // 同轨相邻（按源起点顺序）校准结果不得重叠；cascade 的 rounding 碰撞只报告
  const calibratedSorted = cues
    .filter((c) => pointMappings[c.id]?.status === 'calibrated')
    .slice()
    .sort((a, b) => a.startMs - b.startMs);
  for (let i = 1; i < calibratedSorted.length; i += 1) {
    const prev = calibratedSorted[i - 1];
    const cur = calibratedSorted[i];
    const pm = pointMappings[prev.id];
    const cm = pointMappings[cur.id];
    if (!pm || !cm) continue;
    if ((cm.mappedStartMs as number) < (pm.mappedEndMs as number)) {
      const coll = issue(
        'collision',
        `${prev.id} 与 ${cur.id} 校准取整后相撞：[${pm.mappedStartMs},${pm.mappedEndMs}) 与 [${cm.mappedStartMs},${cm.mappedEndMs}) 重叠，不静默挤开`,
        { cueId: cur.id, cueIds: [prev.id, cur.id] },
      );
      pointMappings[cur.id].issues.push(coll);
      issues.push(coll);
    }
  }

  // 生成可发布轨：只替换已校准句；未校准句保留原时标（另行标注待校准）
  const calibratedCues: Cue[] = cues.map((cue) => {
    const m = pointMappings[cue.id];
    if (m && m.status === 'calibrated' && m.mappedStartMs != null && m.mappedEndMs != null) {
      return { ...cue, startMs: m.mappedStartMs, endMs: m.mappedEndMs };
    }
    return cue;
  });

  const publishable =
    index.valid && cues.length > 0 && uncalibratedCueIds.length === 0 && issues.length === 0;
  // 空轨：没有可发布内容时不因「无句」而伪报可发布
  const finalPublishable = cues.length === 0 ? false : publishable;

  return {
    anchors: index.anchors,
    index,
    status: 'ok',
    pointMappings,
    calibratedCues,
    uncalibratedCueIds,
    issues,
    publishable: finalPublishable,
  };
}

/**
 * 工程级解析：把已采用的映射与「当前媒体版本」对齐。
 * 媒体换版后旧映射视为过期（stale），绝不把旧校准轨重新挂到新媒体上。
 */
export function resolveProjectSync(
  doc: Pick<ProjectDoc, 'sync' | 'cues' | 'media'>,
  currentMediaVersion: string = mediaVersionOf(doc.media ?? null),
): ProjectSyncView {
  const sync = doc.sync;
  const original = doc.cues;
  if (!sync) {
    return { status: 'none', resolution: null, activeCues: original, mediaVersion: currentMediaVersion };
  }
  if (!sync.adopted) {
    return {
      status: 'unadopted',
      message: '锚点尚为候选，未采用；高亮与导出仍使用原轨（不会覆盖原字幕时间）',
      resolution: null,
      activeCues: original,
      mediaVersion: currentMediaVersion,
    };
  }
  if (sync.mediaVersion !== currentMediaVersion) {
    return {
      status: 'stale',
      message: `映射采用的媒体版本「${sync.mediaVersion}」与当前媒体「${currentMediaVersion}」不一致：旧映射已过期，不会挂到新媒体`,
      resolution: null,
      activeCues: original,
      mediaVersion: currentMediaVersion,
    };
  }
  // 采用后：只有 adopted 时冻结的锚点快照参与映射；后续候选编辑不得静默改变已采用结果
  const applied = sync.appliedAnchors.length > 0 ? sync.appliedAnchors : sync.anchors;
  const index = buildSyncIndex(applied);
  if (!index.valid) {
    return {
      status: 'invalid',
      message: `锚点结构非法：${index.errors[0] ?? '未知错误'}`,
      resolution: null,
      activeCues: original,
      mediaVersion: currentMediaVersion,
    };
  }
  const resolution = resolveTrackSync(doc.cues, applied, doc.media?.durationMs ?? 0);
  return { status: 'ok', resolution, activeCues: resolution.calibratedCues, mediaVersion: currentMediaVersion };
}

/**
 * 快照求值守卫：异步/延迟取整时先调用。版本不一致则返回 null，
 * 防止「过期求值」把旧轨重新挂到当前媒体。
 */
export function evaluateSyncSnapshot(
  doc: Pick<ProjectDoc, 'sync' | 'cues' | 'media'>,
  expectedMediaVersion: string,
): TrackSyncResolution | null {
  if (mediaVersionOf(doc.media ?? null) !== expectedMediaVersion) return null;
  const view = resolveProjectSync(doc, expectedMediaVersion);
  return view.status === 'ok' ? view.resolution : null;
}

/** 找出改锚后映射发生变化的句（源目标双侧索引更新后用于刷新涉及句）。 */
export function diffAffectedCueIds(
  before: TrackSyncResolution | null,
  after: TrackSyncResolution | null,
): string[] {
  if (!before || !after) return after?.uncalibratedCueIds.slice() ?? [];
  const changed: string[] = [];
  const ids = new Set([...Object.keys(before.pointMappings), ...Object.keys(after.pointMappings)]);
  for (const id of ids) {
    const b = before.pointMappings[id];
    const a = after.pointMappings[id];
    const same =
      b &&
      a &&
      b.status === a.status &&
      b.mappedStartMs === a.mappedStartMs &&
      b.mappedEndMs === a.mappedEndMs;
    if (!same) changed.push(id);
  }
  return changed;
}
