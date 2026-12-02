/**
 * 字素（grapheme cluster）工具。
 * 使用 Intl.Segmenter 的 grapheme 粒度：组合字符（如 e + U+0301）、
 * emoji ZWJ 序列等都视为一个不可拆的显示字素。
 */

let segmenter: Intl.Segmenter | null = null;

function getSegmenter(): Intl.Segmenter {
  if (!segmenter) {
    // Node 22 与现代浏览器均内置完整 ICU
    segmenter = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
  }
  return segmenter;
}

/** 把文本切分为字素数组；各字素拼接后与原文完全一致。 */
export function segmentGraphemes(text: string): string[] {
  return Array.from(getSegmenter().segment(text), (part) => part.segment);
}

/** 字素边界拆分：g 为左段保留的字素个数，要求 0 < g < graphemes.length。 */
export function splitTextAtGrapheme(text: string, g: number): { left: string; right: string } | null {
  const graphemes = segmentGraphemes(text);
  if (!Number.isInteger(g) || g <= 0 || g >= graphemes.length) return null;
  return {
    left: graphemes.slice(0, g).join(''),
    right: graphemes.slice(g).join(''),
  };
}

/** 判断字素是否为 ASCII 空白（空格/制表等；换行由调用方先处理）。 */
export function isAsciiWhitespaceGrapheme(g: string): boolean {
  return g === ' ' || g === '\t' || g === '\r' || g === '\n';
}

/** 最大 ASCII 非空白词段：连续的 [!-~] 字符（ASCII 词逐字素拆分规则的判定单位）。 */
export function isAsciiWordChar(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return code >= 0x21 && code <= 0x7e;
}
