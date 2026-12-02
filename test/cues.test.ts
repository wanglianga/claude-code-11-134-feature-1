import { describe, expect, it } from 'vitest';
import { splitCue, mergeCues, editCueTimes, deleteCue, findMergePair, createCueAt } from '../src/core/cues';
import type { Cue } from '../src/core/types';

const cues: Cue[] = [
  { id: 'A', startMs: 0, endMs: 1000, text: '你好世界', source: { kind: 'original' } },
  { id: 'B', startMs: 2000, endMs: 3000, text: '第二句', source: { kind: 'original' } },
];

describe('拆分（严格内部时刻 + 字素边界 + 来源关系）', () => {
  it('在 500ms 与字素边界 2 拆分：时间与文本都正确，子句带来源', () => {
    const r = splitCue(cues, { cueId: 'A', splitMs: 500, graphemeIndex: 2 });
    expect(r.ok).toBe(true);
    const [left, right] = r.children!;
    expect([left.startMs, left.endMs]).toEqual([0, 500]);
    expect([right.startMs, right.endMs]).toEqual([500, 1000]);
    expect(left.text).toBe('你好');
    expect(right.text).toBe('世界');
    expect(left.source).toMatchObject({ kind: 'split', parentId: 'A', rootId: 'A', splitTimeMs: 500, graphemeIndex: 2 });
    expect(right.source).toMatchObject({ kind: 'split', parentId: 'A', rootId: 'A' });
    // 拆分后两子句时间相邻、不重叠，且总数 +1
    expect(r.cues).toHaveLength(3);
    const sorted = [...r.cues!].sort((x, y) => x.startMs - y.startMs);
    expect(sorted[0].endMs).toBe(sorted[1].startMs);
  });

  it('组合字符文本在字素边界拆分时不拆开组合簇', () => {
    const combo: Cue[] = [{ id: 'C', startMs: 0, endMs: 1000, text: 'café', source: { kind: 'original' } }];
    // 字素 c/a/f/é 共 4 个；在索引 3 拆分 → 左 'caf'，右 'é'(e+U+0301)
    const r = splitCue(combo, { cueId: 'C', splitMs: 300, graphemeIndex: 3 });
    expect(r.ok).toBe(true);
    expect(r.children![0].text).toBe('caf');
    expect(r.children![1].text).toBe('é');
    expect(r.children![1].text.normalize('NFC')).toBe('é');
  });

  it('拒绝非严格内部时刻', () => {
    expect(splitCue(cues, { cueId: 'A', splitMs: 0, graphemeIndex: 2 }).ok).toBe(false);
    expect(splitCue(cues, { cueId: 'A', splitMs: 1000, graphemeIndex: 2 }).ok).toBe(false);
    expect(splitCue(cues, { cueId: 'A', splitMs: 1500, graphemeIndex: 2 }).ok).toBe(false);
    expect(splitCue(cues, { cueId: 'A', splitMs: 500.5, graphemeIndex: 2 }).ok).toBe(false);
  });

  it('拒绝非严格内部字素边界', () => {
    expect(splitCue(cues, { cueId: 'A', splitMs: 500, graphemeIndex: 0 }).ok).toBe(false);
    expect(splitCue(cues, { cueId: 'A', splitMs: 500, graphemeIndex: 4 }).ok).toBe(false); // 共 4 字
    expect(splitCue(cues, { cueId: 'A', splitMs: 500, graphemeIndex: 1.5 }).ok).toBe(false);
  });
});

describe('合并（只接受时间相邻，换行连接原文）', () => {
  it('合并相邻的拆分句：文本以 \\n 连接两段原文，时间跨度正确', () => {
    const split = splitCue(cues, { cueId: 'A', splitMs: 500, graphemeIndex: 2 });
    const [l, r] = split.children!;
    const mr = mergeCues(split.cues!, l.id, r.id);
    expect(mr.ok).toBe(true);
    const merged = mr.cues!.find((c) => c.text.includes('\n'))!;
    expect(merged.text).toBe('你好\n世界');
    expect([merged.startMs, merged.endMs]).toEqual([0, 1000]);
    expect(merged.source.kind).toBe('merge');
    if (merged.source.kind === 'merge') expect(merged.source.childIds).toEqual([l.id, r.id]);
    expect(mr.cues).toHaveLength(2); // 合并句 + B
  });

  it('规范 A/B 时间不相邻（中间有空隙）→ 拒绝合并', () => {
    const res = mergeCues(cues, 'A', 'B');
    expect(res.ok).toBe(false);
    expect(res.error).toContain('时间相邻');
  });

  it('findMergePair 优先返回与下一句的相邻对', () => {
    const three: Cue[] = [
      { id: '1', startMs: 0, endMs: 1000, text: '一', source: { kind: 'original' } },
      { id: '2', startMs: 1000, endMs: 2000, text: '二', source: { kind: 'original' } },
      { id: '3', startMs: 2000, endMs: 3000, text: '三', source: { kind: 'original' } },
    ];
    expect(findMergePair(three, '1')).toEqual({ earlier: three[0], later: three[1] });
    // 对中间句 '2'：下一句 '3' 端点相邻 → 返回 ('2','3')
    expect(findMergePair(three, '2')).toEqual({ earlier: three[1], later: three[2] });
    // 末句无后继，回退到与前一句的对
    expect(findMergePair(three, '3')).toEqual({ earlier: three[1], later: three[2] });
  });

  it('合并非连续 id（即使时间端点看似相接）被连续性校验拒绝', () => {
    const three: Cue[] = [
      { id: '1', startMs: 0, endMs: 1000, text: '一', source: { kind: 'original' } },
      { id: '2', startMs: 1000, endMs: 2000, text: '二', source: { kind: 'original' } },
      { id: '3', startMs: 2000, endMs: 3000, text: '三', source: { kind: 'original' } },
    ];
    const r = mergeCues(three, '1', '3');
    expect(r.ok).toBe(false);
    expect(r.error).toContain('相邻');
  });

  it('合并保留含已有换行的原文（再合并用换行连接）', () => {
    const adjacent: Cue[] = [
      { id: 'M1', startMs: 0, endMs: 1000, text: '行A1\n行A2', source: { kind: 'merge', childIds: ['x', 'y'] } },
      { id: 'M2', startMs: 1000, endMs: 2000, text: '行B1', source: { kind: 'original' } },
    ];
    const r = mergeCues(adjacent, 'M1', 'M2');
    expect(r.ok).toBe(true);
    expect(r.cues![0].text).toBe('行A1\n行A2\n行B1');
  });
});

describe('入出点编辑与删除', () => {
  it('合法时间编辑成功并保留其他字段', () => {
    const r = editCueTimes(cues, 'B', { startMs: 1500, endMs: 2500 }, 5000);
    expect(r.ok).toBe(true);
    const b = r.cues!.find((c) => c.id === 'B')!;
    expect([b.startMs, b.endMs]).toEqual([1500, 2500]);
    expect(b.text).toBe('第二句');
  });

  it('编辑造成重叠 → 拒绝且不返回新轨', () => {
    const r = editCueTimes(cues, 'B', { startMs: 500, endMs: 2500 }, 5000); // 与 A[0,1000) 重叠
    expect(r.ok).toBe(false);
    expect(r.error).toContain('重叠');
  });

  it('出点超出媒体末端 → 拒绝', () => {
    const r = editCueTimes(cues, 'B', { endMs: 5001 }, 5000);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('超出媒体末端');
  });

  it('end<=start 与非整数被拒绝', () => {
    expect(editCueTimes(cues, 'A', { endMs: 0 }, 5000).ok).toBe(false);
    expect(editCueTimes(cues, 'A', { startMs: 1.2 }, 5000).ok).toBe(false);
  });

  it('删除返回过滤后的轨', () => {
    expect(deleteCue(cues, 'A').cues).toHaveLength(1);
    expect(deleteCue(cues, 'nope').ok).toBe(false);
  });

  it('createCueAt 生成合法的 1000ms 默认句并夹紧到媒体末端', () => {
    const c = createCueAt(4800, 5000);
    expect(c.startMs).toBe(4000);
    expect(c.endMs).toBe(5000);
    expect(c.endMs > c.startMs).toBe(true);
    const c2 = createCueAt(100, 5000);
    expect([c2.startMs, c2.endMs]).toEqual([100, 1100]);
  });
});
