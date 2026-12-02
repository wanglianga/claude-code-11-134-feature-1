import { describe, expect, it } from 'vitest';
import {
  floorCurrentTimeMs,
  isCueVisibleAt,
  visibleCueAt,
  validateTrack,
  pointerXToMs,
  formatMs,
} from '../src/core/time';
import type { Cue } from '../src/core/types';

const A: Cue = { id: 'A', startMs: 0, endMs: 1000, text: 'A', source: { kind: 'original' } };
const B: Cue = { id: 'B', startMs: 2000, endMs: 3000, text: 'B', source: { kind: 'original' } };

describe('媒体时间换算（题目权威规则）', () => {
  it('floor(currentTime*1000)：小数向下取整', () => {
    expect(floorCurrentTimeMs(0)).toBe(0);
    expect(floorCurrentTimeMs(0.9999)).toBe(999);
    expect(floorCurrentTimeMs(1.0)).toBe(1000);
    expect(floorCurrentTimeMs(2.0004)).toBe(2000);
    expect(floorCurrentTimeMs(2.999999)).toBe(2999);
    expect(floorCurrentTimeMs(4.999999)).toBe(4999);
  });

  it('非法/负值 currentTime 安全归 0', () => {
    expect(floorCurrentTimeMs(Number.NaN)).toBe(0);
    expect(floorCurrentTimeMs(-0.5)).toBe(0);
    expect(floorCurrentTimeMs(Infinity)).toBe(0);
  });

  it('恰好到出点：start<=t<end，t=end 时句子消失', () => {
    expect(isCueVisibleAt(A, 999)).toBe(true);
    expect(isCueVisibleAt(A, 1000)).toBe(false); // 恰到出点
    expect(isCueVisibleAt(A, 0)).toBe(true);
    expect(isCueVisibleAt(B, 2000)).toBe(true); // 邻接入点
    expect(isCueVisibleAt(B, 3000)).toBe(false);
  });

  it('5000ms 规范轨在关键时刻的可见句', () => {
    const cues = [A, B];
    expect(visibleCueAt(cues, 0)?.id).toBe('A');
    expect(visibleCueAt(cues, 999)?.id).toBe('A');
    expect(visibleCueAt(cues, 1000)).toBeNull(); // A 已出，B 未入
    expect(visibleCueAt(cues, 1500)).toBeNull();
    expect(visibleCueAt(cues, 2000)?.id).toBe('B');
    expect(visibleCueAt(cues, 2999)?.id).toBe('B');
    expect(visibleCueAt(cues, 3000)).toBeNull();
    expect(visibleCueAt(cues, 4999)).toBeNull();
  });
});

describe('轨道校验', () => {
  it('允许相邻端点，禁止重叠', () => {
    const adj: Cue[] = [
      { id: '1', startMs: 0, endMs: 1000, text: 'x', source: { kind: 'original' } },
      { id: '2', startMs: 1000, endMs: 2000, text: 'y', source: { kind: 'original' } },
    ];
    expect(validateTrack(adj, 5000)).toHaveLength(0);

    const overlap: Cue[] = [
      { id: '1', startMs: 0, endMs: 1500, text: 'x', source: { kind: 'original' } },
      { id: '2', startMs: 1000, endMs: 2000, text: 'y', source: { kind: 'original' } },
    ];
    const issues = validateTrack(overlap, 5000);
    expect(issues.some((i) => i.code === 'overlap')).toBe(true);
  });

  it('拒绝负入点、end<=start、超出媒体末端、非整数', () => {
    const bad: Cue[] = [
      { id: 'n1', startMs: -1, endMs: 1000, text: '', source: { kind: 'original' } },
      { id: 'n2', startMs: 2000, endMs: 2000, text: '', source: { kind: 'original' } },
      { id: 'n3', startMs: 4000, endMs: 6000, text: '', source: { kind: 'original' } },
      { id: 'n4', startMs: 1.5, endMs: 2000, text: '', source: { kind: 'original' } },
    ];
    const codes = validateTrack(bad, 5000).map((i) => i.code);
    expect(codes).toContain('negative-start');
    expect(codes).toContain('end-not-greater');
    expect(codes).toContain('beyond-media');
    expect(codes).toContain('not-integer');
  });
});

describe('时间轴坐标与格式化', () => {
  it('指针 x 映射为整数毫秒并夹紧', () => {
    expect(pointerXToMs(0, 1000, 5000)).toBe(0);
    expect(pointerXToMs(500, 1000, 5000)).toBe(2500);
    expect(pointerXToMs(1000, 1000, 5000)).toBe(5000);
    expect(pointerXToMs(-20, 1000, 5000)).toBe(0);
    expect(pointerXToMs(1200, 1000, 5000)).toBe(5000);
  });

  it('formatMs 输出毫米级时间码', () => {
    expect(formatMs(0)).toBe('00:00.000');
    expect(formatMs(1000)).toBe('00:01.000');
    expect(formatMs(2500)).toBe('00:02.500');
    expect(formatMs(5000)).toBe('00:05.000');
  });
});
