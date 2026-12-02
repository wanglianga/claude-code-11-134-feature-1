import { describe, expect, it } from 'vitest';
import { planClampDrag, planCascadeDrag, planDragBundle } from '../src/core/drag';
import type { Cue } from '../src/core/types';

const A: Cue = { id: 'cue-A', startMs: 0, endMs: 1000, text: 'A句', source: { kind: 'original' } };
const B: Cue = { id: 'cue-B', startMs: 2000, endMs: 3000, text: 'B句', source: { kind: 'original' } };
const MEDIA = 5000;

describe('题目规范样例：媒体 5000，A[0,1000) B[2000,3000)，A 拖到 2500', () => {
  it('夹紧策略：A→[1000,2000)，B 不变（与题面数值完全一致）', () => {
    const plan = planClampDrag([A, B], 'cue-A', 2500, MEDIA);
    expect(plan.rejected).toBe(false);
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]).toMatchObject({
      cueId: 'cue-A',
      oldStartMs: 0,
      oldEndMs: 1000,
      newStartMs: 1000,
      newEndMs: 2000,
      deltaMs: 1000,
    });
    const a = plan.resultCues.find((c) => c.id === 'cue-A')!;
    const b = plan.resultCues.find((c) => c.id === 'cue-B')!;
    expect([a.startMs, a.endMs]).toEqual([1000, 2000]);
    expect([b.startMs, b.endMs]).toEqual([2000, 3000]);
    // 持续时间保持
    expect(a.endMs - a.startMs).toBe(1000);
  });

  it('联动策略：A→[2500,3500)，B→[3500,4500)（与题面数值完全一致）', () => {
    const plan = planCascadeDrag([A, B], 'cue-A', 2500, MEDIA);
    expect(plan.rejected).toBe(false);
    const byId = new Map(plan.changes.map((c) => [c.cueId, c]));
    expect(byId.get('cue-A')).toMatchObject({ newStartMs: 2500, newEndMs: 3500, deltaMs: 2500 });
    expect(byId.get('cue-B')).toMatchObject({ newStartMs: 3500, newEndMs: 4500, deltaMs: 1500 });
    const a = plan.resultCues.find((c) => c.id === 'cue-A')!;
    const b = plan.resultCues.find((c) => c.id === 'cue-B')!;
    expect([a.startMs, a.endMs]).toEqual([2500, 3500]);
    expect([b.startMs, b.endMs]).toEqual([3500, 4500]);
    expect(b.endMs - b.startMs).toBe(1000);
    // 无重叠且相邻端点
    expect(a.endMs).toBe(b.startMs);
  });

  it('bundle 同时预演两路，供对话框对比', () => {
    const bundle = planDragBundle([A, B], 'cue-A', 2500, MEDIA);
    expect(bundle.clamp.strategy).toBe('clamp');
    expect(bundle.cascade.strategy).toBe('cascade');
    expect(bundle.clamp.changes.length).toBe(1);
    expect(bundle.cascade.changes.length).toBe(2);
  });
});

describe('拖动边界与拒绝规则', () => {
  it('指针目标超出媒体末端：两路都整次拒绝（不截短不删句）', () => {
    // A 时长 1000，目标起点 4500 → 终点 5500 > 5000
    const clamp = planClampDrag([A, B], 'cue-A', 4500, MEDIA);
    const cascade = planCascadeDrag([A, B], 'cue-A', 4500, MEDIA);
    expect(clamp.rejected).toBe(true);
    expect(cascade.rejected).toBe(true);
    expect(clamp.reason).toContain('超出媒体末端');
    expect(clamp.resultCues).toHaveLength(0);
    expect(cascade.resultCues).toHaveLength(0);
  });

  it('指针原始终点超出媒体末端时，即使无后句也整次拒绝', () => {
    const onlyA: Cue[] = [A];
    // desired=4900，D=1000 → 原始终点 5900 > 5000
    const plan = planClampDrag(onlyA, 'cue-A', 4900, MEDIA);
    expect(plan.rejected).toBe(true);
    expect(plan.reason).toContain('超出媒体末端');
  });

  it('指针目标恰好在媒体末端内（终点==时长）允许', () => {
    const onlyA: Cue[] = [A]; // D=1000
    const plan = planClampDrag(onlyA, 'cue-A', 4000, MEDIA); // 终点 5000
    expect(plan.rejected).toBe(false);
    const a = plan.resultCues.find((c) => c.id === 'cue-A')!;
    expect([a.startMs, a.endMs]).toEqual([4000, 5000]);
  });

  it('拖动只向后：指针早于原起点时不向前移动', () => {
    const plan = planClampDrag([A, B], 'cue-A', -500, MEDIA);
    expect(plan.rejected).toBe(false);
    const a = plan.resultCues.find((c) => c.id === 'cue-A')!;
    expect(a.startMs).toBe(0); // 保持原位
    expect(plan.changes).toHaveLength(0); // 无实际变化
  });

  it('联动链遇到未碰撞后句即停止，更后面的句保持不动', () => {
    // A[0,1000)，B[2000,3000)，C[3000,3200)；把 A 拖到 2500
    // A[2500,3500) 撞 B → B[3500,4500)；B 新终点 4500 撞 C(原 start 3000) → C 推到 [4500,4700)
    const C: Cue = { id: 'cue-C', startMs: 3000, endMs: 3200, text: 'C句', source: { kind: 'original' } };
    const plan = planCascadeDrag([A, B, C], 'cue-A', 2500, MEDIA);
    expect(plan.rejected).toBe(false);
    const byId = new Map(plan.resultCues.map((c) => [c.id, c]));
    expect([byId.get('cue-A')!.startMs, byId.get('cue-A')!.endMs]).toEqual([2500, 3500]);
    expect([byId.get('cue-B')!.startMs, byId.get('cue-B')!.endMs]).toEqual([3500, 4500]);
    expect([byId.get('cue-C')!.startMs, byId.get('cue-C')!.endMs]).toEqual([4500, 4700]);
  });

  it('联动推送链超出媒体末端时整次拒绝', () => {
    // A 拖到 2500 → B 到 [3500,4500)；再加 D[4600,4800) 不撞（4600>=4500）→ 不动。
    // 构造 C[4400,4600)：B 推到 [3500,4500) 撞 C(start4400<4500) → C→[4500,4700) 合法；
    // 再加 D[4700,4900) 相邻不撞。改用 C[4500,4900)：B→[3500,4500) 与 C 端点相邻不撞。
    // 直接构造会越界的链：B 时长 2000 的情形
    const BigB: Cue = { id: 'bigB', startMs: 2000, endMs: 4000, text: '长B', source: { kind: 'original' } };
    // A 拖到 2500 → A[2500,3500)；BigB 原 [2000,4000) 碰撞 → 推到 [3500,5500) 超 5000
    const plan = planCascadeDrag([A, BigB], 'cue-A', 2500, MEDIA);
    expect(plan.rejected).toBe(true);
    expect(plan.reason).toContain('超出媒体末端');
  });

  it('夹紧策略对相邻后句只能贴到其入点（A 与 B 相邻时拖不动）', () => {
    const adjB: Cue = { id: 'cue-B', startMs: 1000, endMs: 2000, text: 'B', source: { kind: 'original' } };
    const plan = planClampDrag([A, adjB], 'cue-A', 500, MEDIA);
    expect(plan.rejected).toBe(false);
    const a = plan.resultCues.find((c) => c.id === 'cue-A')!;
    expect(a.startMs).toBe(0); // upper = 1000-1000 = 0
  });

  it('规划结果保留 cue 对象的文本与来源（原子提交不丢字段）', () => {
    const tagged: Cue = { ...A, text: '带\n换行', source: { kind: 'split', parentId: 'p', rootId: 'r', splitTimeMs: 500, graphemeIndex: 2 } };
    const plan = planClampDrag([tagged, B], 'cue-A', 2500, MEDIA);
    const a = plan.resultCues.find((c) => c.id === 'cue-A')!;
    expect(a.text).toBe('带\n换行');
    expect(a.source.kind).toBe('split');
  });
});
