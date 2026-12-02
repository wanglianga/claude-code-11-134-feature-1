import { describe, expect, it } from 'vitest';
import { layoutText, layoutCue, type TextMeasurer } from '../src/core/layout';
import { segmentGraphemes } from '../src/core/grapheme';
import { DEFAULT_SETTINGS } from '../src/core/types';

/**
 * 确定性测量器：
 *  - 普通 ASCII 字符 10px，空格 8px；
 *  - 非 ASCII 字素（含组合簇/CJK/emoji）默认每个 40px（可被 clusterWidths 覆盖）。
 * 与 Canvas measureText 一样按「传入片段」整体测量。
 */
function makeMeasurer(clusterWidths: Record<string, number> = {}): TextMeasurer {
  return {
    measure(text: string): number {
      if (text in clusterWidths) return clusterWidths[text];
      if (text === ' ') return 8;
      if (/^[\x21-\x7e]+$/.test(text)) return text.length * 10;
      // 片段可能是单个非 ASCII 字素簇
      return 40;
    },
  };
}

const opts = (contentWidth: number, maxLines = 2) => ({
  contentWidth,
  maxLines,
  lineHeight: 64,
  fontReady: true,
  fontString: '500 46px test',
});

describe('断行：贪心从左到右尽量装满', () => {
  it('CJK 按字素贪心，每行装到放不下为止', () => {
    const lines = layoutText('你好世界你好', makeMeasurer(), opts(100)); // 每字 40 → 每行 2 字(80)
    expect(lines.map((l) => l.text)).toEqual(['你好', '世界', '你好']);
  });

  it('行宽恰好等于可用宽度时不折行（<= 判定）', () => {
    const lines = layoutText('你好', makeMeasurer(), opts(80));
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toBe('你好');
  });

  it('显式 \\n 强制硬换行，且原文不丢字符', () => {
    const lines = layoutText('第一行\n第二行', makeMeasurer(), opts(1000));
    expect(lines.map((l) => l.text)).toEqual(['第一行', '第二行']);
    expect(lines.map((l) => l.text).join('')).toBe('第一行第二行');
  });

  it('合并句的换行连接原文被保留为硬断行', () => {
    const lines = layoutText('hello\nworld', makeMeasurer(), opts(1000));
    expect(lines.map((l) => l.text)).toEqual(['hello', 'world']);
  });
});

describe('断行：ASCII 词规则', () => {
  it('ASCII 词默认整体保留，在空格处换到下一行', () => {
    // hello=50, 空格=8, world=50；行宽 108：50+8+50=108 恰好一行
    const fit = layoutText('hello world', makeMeasurer(), opts(108));
    expect(fit.map((l) => l.text)).toEqual(['hello world']);

    // 行宽 107：整词 world 放不下 → 词边界换行，行尾空格被裁剪
    const wrap = layoutText('hello world', makeMeasurer(), opts(107));
    expect(wrap.map((l) => l.text)).toEqual(['hello', 'world']);
  });

  it('ASCII 词自身宽过整行时才逐字素拆分', () => {
    // abcdefghij = 10 字符 *10 = 100 > 行宽 60 → 每行 6 个字符
    const lines = layoutText('abcdefghij', makeMeasurer(), opts(60));
    expect(lines.map((l) => l.text)).toEqual(['abcdef', 'ghij']);
  });

  it('超长 ASCII 词与前文混排时仍贪心填满当前行', () => {
    // CJK 字 40；行宽 70：先放「你」(40)，超长词 abcdefghij 逐字符（每字 10）：
    // 依次 a=50、b=60、c=70 填满第一行；d..j 共 7 字 = 70 恰好填满第二行
    const lines = layoutText('你abcdefghij', makeMeasurer(), opts(70));
    expect(lines.map((l) => l.text)).toEqual(['你abc', 'defghij']);
  });

  it('普通短 ASCII 词不会在词中被拆开', () => {
    // 行宽 60：hello(50) 放得下；再加空格+world 放不下 → hello 整词一行
    const lines = layoutText('hello world', makeMeasurer(), opts(60));
    expect(lines.map((l) => l.text)).toEqual(['hello', 'world']);
  });
});

describe('断行：不拆显示字素', () => {
  it('e + U+0301 组合簇始终作为整体出现在同一行', () => {
    // 显式 NFD：combo = 'e' + U+0301；文本 x + combo + y
    const combo = 'é';
    const combiningMark = '́';
    const text = `x${combo}y`;
    const m = makeMeasurer({ [combo]: 30, x: 10, y: 10 });
    const lines = layoutText(text, m, opts(35));
    // x(10) 后组合簇(30) → 40>35 折行；组合簇独占一行且完整
    expect(lines.map((l) => l.text)).toEqual(['x', combo, 'y']);
    const eLine = lines.find((l) => l.text.includes(combiningMark));
    expect(eLine?.text).toBe(combo);
    expect(segmentGraphemes(eLine!.text)).toHaveLength(1); // 一个显示字素（e+组合记号不拆）
  });

  it('emoji ZWJ 序列不会被拆到两行', () => {
    const family = '👨‍👩‍👧';
    const m: TextMeasurer = { measure: (t) => (t === family ? 120 : 40) };
    const lines = layoutText(`A${family}B`, m, opts(100));
    // A(40) 后 family(120) 放不下 → family 整体独占一行
    expect(lines.some((l) => l.text === family)).toBe(true);
    for (const l of lines) {
      if (l.text.includes('👨')) expect(l.text).toContain('👩‍👧');
    }
  });
});

describe('最大行数与超限', () => {
  it('行数超过 maxLines 时 overflow=true 且仍返回全部行（不删字缩字）', () => {
    const lines = layoutText('你好世界你好', makeMeasurer(), opts(100, 1)); // 3 行
    expect(lines).toHaveLength(3);
    const settings = { ...DEFAULT_SETTINGS, maxLines: 1 };
    const overflowLayout = layoutCue('c1', '你好世界你好', settings, 200, makeMeasurer(), true);
    expect(overflowLayout.lineCount).toBeGreaterThan(1);
    expect(overflowLayout.overflow).toBe(true);
  });

  it('未超限时 overflow=false', () => {
    const layout = layoutCue('c1', '你好', DEFAULT_SETTINGS, 1920, makeMeasurer(), true);
    expect(layout.overflow).toBe(false);
    expect(layout.lineCount).toBe(1);
  });

  it('fontReady 标记透传到布局结果', () => {
    const layout = layoutCue('c1', '你好', DEFAULT_SETTINGS, 1920, makeMeasurer(), false);
    expect(layout.fontReady).toBe(false);
    expect(layout.fontString).toContain('46px');
  });
});
