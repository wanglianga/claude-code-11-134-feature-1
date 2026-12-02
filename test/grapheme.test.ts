import { describe, expect, it } from 'vitest';
import { segmentGraphemes, splitTextAtGrapheme } from '../src/core/grapheme';

describe('字素切分（Intl.Segmenter grapheme）', () => {
  it('组合字符 e + U+0301 是一个字素，全文切分后可无损拼回', () => {
    const text = 'café'; // c a f é(e+组合 acute)
    const gs = segmentGraphemes(text);
    expect(gs).toEqual(['c', 'a', 'f', 'é']);
    expect(gs.join('')).toBe(text);
  });

  it('中文按字切分', () => {
    expect(segmentGraphemes('你好世界')).toEqual(['你', '好', '世', '界']);
  });

  it('emoji ZWJ 序列作为单个字素', () => {
    const family = '👨‍👩‍👧';
    const gs = segmentGraphemes(family);
    expect(gs.length).toBe(1);
    expect(gs[0]).toBe(family);
  });

  it('在严格内部字素边界拆分组合字符文本', () => {
    const text = 'café世界';
    // 字素：c / a / f / é / 世 / 界
    const r = splitTextAtGrapheme(text, 4);
    expect(r).not.toBeNull();
    expect(r!.left).toBe('café'); // 组合簇完整保留在左段
    expect(r!.right).toBe('世界');
    expect(r!.left + r!.right).toBe(text);

    const r2 = splitTextAtGrapheme(text, 3);
    expect(r2!.left).toBe('caf');
    expect(r2!.right).toBe('é世界'); // 组合簇完整在右段
  });

  it('边界必须严格内部', () => {
    const text = '你好';
    expect(splitTextAtGrapheme(text, 0)).toBeNull();
    expect(splitTextAtGrapheme(text, 2)).toBeNull();
    expect(splitTextAtGrapheme(text, 1)?.left).toBe('你');
  });

  it('含合并硬换行的文本按字素切分保留换行', () => {
    const gs = segmentGraphemes('第一行\n第二行');
    expect(gs.includes('\n')).toBe(true);
    expect(gs.join('')).toBe('第一行\n第二行');
  });
});
