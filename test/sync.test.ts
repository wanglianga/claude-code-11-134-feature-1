import { describe, expect, it } from 'vitest';
import {
  addSyncAnchor,
  buildSyncIndex,
  diffAffectedCueIds,
  evaluateSyncSnapshot,
  locateSourceSegment,
  locateTargetSegment,
  mapSourceToTarget,
  mapTargetToSource,
  mediaVersionOf,
  removeSyncAnchor,
  resolveProjectSync,
  resolveTrackSync,
  roundRationalHalfUp,
  updateSyncAnchor,
  validateAnchors,
  reduceRational,
  type SyncAnchor,
} from '../src/core/sync';
import { createEmptySyncDoc, DEFAULT_SETTINGS } from '../src/core/types';
import type { Cue, MediaInfo, ProjectDoc } from '../src/core/types';

const anchorsAB: SyncAnchor[] = [
  { id: 'a0', sourceMs: 0, targetMs: 100 },
  { id: 'a1', sourceMs: 1000, targetMs: 1300 },
];

const anchorsABC: SyncAnchor[] = [
  { id: 'a0', sourceMs: 0, targetMs: 100 },
  { id: 'a1', sourceMs: 1000, targetMs: 1300 },
  { id: 'a2', sourceMs: 2000, targetMs: 2100 },
];

const cue = (id: string, startMs: number, endMs: number): Cue => ({
  id,
  startMs,
  endMs,
  text: id,
  source: { kind: 'original' },
});

function docWith(cues: Cue[], anchors: SyncAnchor[], adopted: boolean, media: MediaInfo | null): ProjectDoc {
  return {
    id: 'p',
    name: 'p',
    media,
    settings: DEFAULT_SETTINGS,
    cues,
    sync: { anchors, appliedAnchors: adopted ? anchors : [], adopted, mediaVersion: mediaVersionOf(media), adoptedRevision: adopted ? 2 : 0 },
    revision: 2,
    updatedAt: 0,
  };
}

describe('有理数取整：非负四舍五入、中点进 1', () => {
  it('半数进 1，其余就近', () => {
    expect(roundRationalHalfUp({ num: 5, den: 2 })).toBe(3); // 2.5 → 3
    expect(roundRationalHalfUp({ num: 7, den: 2 })).toBe(4); // 3.5 → 4
    expect(roundRationalHalfUp({ num: 4, den: 2 })).toBe(2);
    expect(roundRationalHalfUp({ num: 3, den: 2 })).toBe(2); // 1.5 → 2
    expect(roundRationalHalfUp({ num: 1, den: 3 })).toBe(0); // 0.333 → 0
    expect(roundRationalHalfUp({ num: 2, den: 3 })).toBe(1); // 0.666 → 1
    expect(roundRationalHalfUp({ num: 0, den: 1 })).toBe(0);
  });

  it('拒绝非法有理数', () => {
    expect(() => roundRationalHalfUp({ num: 1, den: 0 })).toThrow();
    expect(() => roundRationalHalfUp({ num: -1, den: 1 })).toThrow();
  });
});

describe('题目给出的分段映射数值', () => {
  it('源0→媒体100、源1000→媒体1300：源500→媒体700（保留有理数与锚段）', () => {
    const index = buildSyncIndex(anchorsAB);
    const m = mapSourceToTarget(index, 500);
    expect(m.ok).toBe(true);
    expect(m.rational).toEqual({ num: 700, den: 1 });
    expect(m.roundedMs).toBe(700);
    expect(m.segment?.leftId).toBe('a0');
    expect(m.segment?.rightId).toBe('a1');
    expect(m.atAnchor).toBe(false);
  });

  it('加第二锚段后比例不同：源1500→媒体1700；反向1700→1500', () => {
    const index = buildSyncIndex(anchorsABC);
    const fwd = mapSourceToTarget(index, 1500);
    expect(fwd.rational).toEqual({ num: 1700, den: 1 });
    expect(fwd.roundedMs).toBe(1700);
    expect(fwd.segment?.leftId).toBe('a1');
    expect(fwd.segment?.rightId).toBe('a2');

    const back = mapTargetToSource(index, 1700);
    expect(back.ok).toBe(true);
    expect(back.roundedMs).toBe(1500);
    expect(back.segment?.leftId).toBe('a1');
  });

  it('非整数比例保留有理数，发布时才取整（源5000处 3:4 比例）', () => {
    // 段 [0→1000, 0→1300]：源 250 → 325 恰好整数；用 [0,3)→[0,4) 构造非整数
    const idx = buildSyncIndex([
      { id: 'x', sourceMs: 0, targetMs: 0 },
      { id: 'y', sourceMs: 3, targetMs: 4 },
    ]);
    const m = mapSourceToTarget(idx, 1);
    expect(m.rational).toEqual({ num: 4, den: 3 }); // 1.333 保留有理数
    expect(m.roundedMs).toBe(1);
    const m2 = mapSourceToTarget(idx, 2);
    expect(m2.rational).toEqual({ num: 8, den: 3 }); // 2.666
    expect(m2.roundedMs).toBe(3);
  });

  it('锚范围之外不外推：逆向同样拒绝', () => {
    const index = buildSyncIndex(anchorsAB);
    expect(mapSourceToTarget(index, -1).ok).toBe(false);
    expect(mapSourceToTarget(index, -1).reason).toBe('before-range');
    expect(mapSourceToTarget(index, 1001).ok).toBe(false);
    expect(mapSourceToTarget(index, 1001).reason).toBe('after-range');
    expect(mapTargetToSource(index, 99).ok).toBe(false);
    expect(mapTargetToSource(index, 1301).reason).toBe('after-range');
  });

  it('锚点本身映射恒等，并标记 atAnchor', () => {
    const index = buildSyncIndex(anchorsABC);
    const m = mapSourceToTarget(index, 1000);
    expect(m.atAnchor).toBe(true);
    expect(m.roundedMs).toBe(1300);
  });
});

describe('双向定位（源/媒体互相定位，二分）', () => {
  it('locateSourceSegment / locateTargetSegment 给出锚段与越界标志', () => {
    const index = buildSyncIndex(anchorsABC);
    const s = locateSourceSegment(index, 1500);
    expect(s.after).toBe(false);
    expect(s.atAnchor).toBe(false);
    expect(s.segment?.index).toBe(1); // 第二段
    const t = locateTargetSegment(index, 1700);
    expect(t.segment?.index).toBe(1);
    expect(locateSourceSegment(index, 2500).after).toBe(true);
    expect(locateTargetSegment(index, 50).before).toBe(true);
  });

  it('百段锚的连续跳转：随机存取均 O(log n) 且结果与线性参考一致', () => {
    const many: SyncAnchor[] = [];
    for (let i = 0; i < 100; i += 1) many.push({ id: `m${i}`, sourceMs: i * 1000, targetMs: i * 1100 });
    const index = buildSyncIndex(many);
    expect(index.valid).toBe(true);
    expect(index.segments).toHaveLength(99);
    // 参考实现：每段比例 1.1，结果 = round(1.1*s)（half-up）
    for (let k = 0; k < 600; k += 1) {
      const s = (k * 137) % 100000; // 跨段随机源时刻
      const m = mapSourceToTarget(index, s);
      expect(m.ok).toBe(true);
      expect(m.rational).toEqual(reduceRational({ num: s * 11, den: 10 }));
      expect(m.roundedMs).toBe(roundRationalHalfUp({ num: s * 11, den: 10 }));
    }
    // 反向定位回到同一时刻
    for (let k = 0; k < 200; k += 1) {
      const s = (k * 271) % (99 * 1000);
      const fwd = mapSourceToTarget(index, s)!;
      const back = mapTargetToSource(index, fwd.roundedMs!);
      // 取整会引入 <1ms 误差，只在段内非端点允许 ±1
      if (!fwd.atAnchor) expect(Math.abs(back.roundedMs! - s)).toBeLessThanOrEqual(1);
    }
  });
});

describe('改中间锚：重建双侧索引并只影响涉及句', () => {
  it('拖动中间锚只生成候选，采用前不影响已采用结果', () => {
    const cues = [cue('c1', 0, 500), cue('c2', 800, 1400), cue('c3', 1600, 2200)];
    const before = resolveTrackSync(cues, anchorsABC, 5000);
    // 拖动 anchor-b：源 1000 → 媒体 1500（候选）
    const cand = updateSyncAnchor(anchorsABC, 'a1', { targetMs: 1500 });
    expect(cand.ok).toBe(true);
    const after = resolveTrackSync(cues, cand.anchors, 5000);
    const affected = diffAffectedCueIds(before, after);
    // c1 止点 500 落在第一段 → 受影响；c2 起止跨段一/段二 → 受影响；c3 在第二段 → 受影响
    expect(affected).toContain('c2');
    // 采用前：resolveProjectSync 取 doc.sync（仍是旧锚）→ 结果应与 before 相同
    const doc = docWith(cues, anchorsABC, true, { name: 'm', durationMs: 5000, kind: 'sample' });
    expect(resolveProjectSync(doc)!.resolution!.pointMappings['c2'].mappedStartMs).toBe(
      before.pointMappings['c2'].mappedStartMs,
    );
  });

  it('把中间锚拖到破坏严格递增的位置被拒绝', () => {
    const bad = updateSyncAnchor(anchorsABC, 'a1', { targetMs: 2100 }); // 与 a2=2100 冲突
    expect(bad.ok).toBe(false);
    expect(bad.errors.join(' ')).toContain('严格递增');
  });
});

describe('取整后零长与碰撞：只定位报告，不静默挤开', () => {
  it('两句边界取整相撞 → 报告 collision，publishable=false，映射未被挤开', () => {
    // 第一段 0→0, 100→300（目标跑得比源快）；第二段 100→300, 200→320（目标跑得比源慢）
    // A 止点源 130（第二段）→ 300 + 30*20/100 = 306；B 起点源 100（恰在锚 q）→ 300。
    // 于是 A=[0,306) 与 B=[300,320) 重叠 → 相撞（源侧本允许，取整后才撞）。
    const idx2 = [
      { id: 'p', sourceMs: 0, targetMs: 0 },
      { id: 'q', sourceMs: 100, targetMs: 300 },
      { id: 'r', sourceMs: 200, targetMs: 320 },
    ];
    const cues3 = [cue('A', 0, 130), cue('B', 100, 200)];
    const res3 = resolveTrackSync(cues3, idx2, 5000);
    expect(res3.publishable).toBe(false);
    expect(res3.issues.some((i) => i.code === 'collision')).toBe(true);
    // 不静默挤开：映射结果仍为原样，未被推走
    expect(res3.pointMappings['B'].mappedStartMs).toBe(300);
    expect(res3.pointMappings['A'].mappedEndMs).toBe(306);
    expect(res3.calibratedCues.find((c) => c.id === 'B')!.startMs).toBe(300);
  });

  it('取整后变零长（起止映射同一毫秒）→ zero-length，不挤开', () => {
    const idx = [
      { id: 'p', sourceMs: 0, targetMs: 0 },
      { id: 'q', sourceMs: 1000, targetMs: 10 },
    ];
    // 源 [995,1000) 在压缩段：止点→10，起点 995→ 9.95→10（half-up）
    const cues = [cue('Z', 995, 1000)];
    const res = resolveTrackSync(cues, idx, 5000);
    const m = res.pointMappings['Z'];
    expect(m.mappedStartMs).toBe(10);
    expect(m.mappedEndMs).toBe(10);
    expect(res.issues.some((i) => i.code === 'zero-length')).toBe(true);
    expect(res.publishable).toBe(false);
  });
});

describe('锚点校验：重复源锚 / 非严格递增 / 非整数', () => {
  it('重复源锚被拒（严格递增）', () => {
    const dup: SyncAnchor[] = [
      { id: 'a', sourceMs: 0, targetMs: 0 },
      { id: 'b', sourceMs: 1000, targetMs: 1000 },
      { id: 'c', sourceMs: 1000, targetMs: 1200 },
    ];
    const errs = validateAnchors(dup);
    expect(errs.some((e) => e.includes('源锚点重复'))).toBe(true);
    expect(buildSyncIndex(dup).valid).toBe(false);
  });

  it('目标非严格递增被拒', () => {
    const bad: SyncAnchor[] = [
      { id: 'a', sourceMs: 0, targetMs: 0 },
      { id: 'b', sourceMs: 1000, targetMs: 1200 },
      { id: 'c', sourceMs: 2000, targetMs: 900 },
    ];
    const errs = validateAnchors(bad);
    expect(errs.some((e) => e.includes('目标锚点必须严格递增'))).toBe(true);
  });

  it('非整数锚被拒；少于 2 个锚被拒', () => {
    expect(validateAnchors([{ id: 'a', sourceMs: 0.5, targetMs: 0 }]).some((e) => e.includes('整数'))).toBe(true);
    expect(validateAnchors([{ id: 'a', sourceMs: 0, targetMs: 0 }]).length).toBe(1);
  });

  it('新增重复源锚整体拒绝且不改动原集合', () => {
    const r = addSyncAnchor(anchorsAB, { sourceMs: 1000, targetMs: 900 });
    expect(r.ok).toBe(false);
    expect(r.anchors).toEqual(anchorsAB);
  });

  it('删除锚点至少保留 2 个', () => {
    const two = removeSyncAnchor(anchorsAB, 'a1');
    expect(two.ok).toBe(false);
    expect(two.error).toContain('至少保留 2 个');
  });
});

describe('媒体换版与过期求值：旧轨不得挂到新媒体', () => {
  it('已采用映射在媒体换版后 stale，活动轨退回原轨', () => {
    const cues = [cue('c1', 0, 500), cue('c2', 800, 1400)];
    const media1: MediaInfo = { name: 'v1.webm', durationMs: 5000, kind: 'imported', blobKey: 'blob:v1' };
    const doc = docWith(cues, anchorsAB, true, media1);
    expect(resolveProjectSync(doc).status).toBe('ok');

    const media2: MediaInfo = { name: 'v1.webm', durationMs: 5000, kind: 'imported', blobKey: 'blob:v2' };
    const view = resolveProjectSync({ ...doc, media: media2 });
    expect(view.status).toBe('stale');
    expect(view.activeCues.map((c) => [c.startMs, c.endMs])).toEqual([
      [0, 500],
      [800, 1400],
    ]);
  });

  it('未采用映射时不改变活动轨（unadopted）', () => {
    const cues = [cue('c1', 0, 500)];
    const view = resolveProjectSync(docWith(cues, anchorsAB, false, null));
    expect(view.status).toBe('unadopted');
    expect(view.activeCues).toEqual(cues);
  });

  it('过期求值守卫：媒体版本不一致返回 null', () => {
    const cues = [cue('c1', 0, 500)];
    const media1: MediaInfo = { name: 'v1.webm', durationMs: 5000, kind: 'imported', blobKey: 'blob:v1' };
    const doc = docWith(cues, anchorsAB, true, media1);
    expect(evaluateSyncSnapshot(doc, 'blob:v0|v1.webm')).toBeNull();
    expect(evaluateSyncSnapshot(doc, mediaVersionOf(media1))?.publishable).toBe(true);
  });
});

describe('可发布性：未校准句阻止发布', () => {
  it('锚范围之外的句子标待校准，禁止发布', () => {
    const cues = [cue('in', 0, 500), cue('out', 1200, 1400)];
    const res = resolveTrackSync(cues, anchorsAB, 5000);
    expect(res.uncalibratedCueIds).toEqual(['out']);
    expect(res.publishable).toBe(false);
    expect(res.pointMappings['out'].issues.some((i) => i.code === 'out-of-range')).toBe(true);
    // 未校准句保留原时标，不被外推
    expect(res.calibratedCues.find((c) => c.id === 'out')!.startMs).toBe(1200);
  });

  it('全部在范围内且无碰撞 → publishable', () => {
    const cues = [cue('c1', 0, 400), cue('c2', 600, 900)];
    const res = resolveTrackSync(cues, anchorsAB, 5000);
    expect(res.publishable).toBe(true);
    expect(res.issues).toHaveLength(0);
  });
});

describe('ProjectDoc 默认同步状态', () => {
  it('空同步文档为未采用、无锚点', () => {
    expect(createEmptySyncDoc()).toEqual({
      anchors: [],
      appliedAnchors: [],
      adopted: false,
      mediaVersion: '__none__',
      adoptedRevision: 0,
    });
  });
});

/** 防止误用：导出工具函数形态稳定 */
it('mapSourceToTarget 对非法索引返回 no-anchors', () => {
  const idx = buildSyncIndex([]);
  expect(mapSourceToTarget(idx, 0).reason).toBe('no-anchors');
});
