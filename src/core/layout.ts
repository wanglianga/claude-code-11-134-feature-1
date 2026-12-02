/**
 * 断行引擎（纯函数 + 可注入测量器，便于单测）。
 *
 * 规则（严格按题目）：
 *  1. 显式 '\n'（合并产生的硬换行）强制分段/断行，原文不丢字符。
 *  2. 断行固定从左到右贪心，每行尽量装满。
 *  3. 绝不拆分显示字素（Intl.Segmenter grapheme：组合字符、emoji 序列整体保留）。
 *  4. ASCII 词（连续 ASCII 非空白串）默认整体在词边界换行；
 *     只有当「该词自身宽度 > 整行可用宽度」时，才按字素逐字符拆分。
 *  5. 超过 maxLines 只产出 overflow 标记并由上层阻止发布，不删字、不缩字。
 */
import { segmentGraphemes, isAsciiWordChar } from './grapheme';
import type { CueLayout, DisplaySettings, LayoutLine } from './types';
import { buildFontString, getFontOption } from './types';

/** 测量器：输入文本片段，返回当前字体下的宽度（逻辑像素）。 */
export interface TextMeasurer {
  measure(text: string): number;
}

export interface LayoutOptions {
  contentWidth: number;
  maxLines: number;
  lineHeight: number;
  fontReady: boolean;
  fontString: string;
}

interface LineItem {
  text: string;
  width: number;
  isSpace: boolean;
}

class LineBuilder {
  items: LineItem[] = [];
  width = 0;

  append(text: string, width: number, isSpace = false): void {
    this.items.push({ text, width, isSpace });
    this.width += width;
  }

  /** 断行前去掉行尾空白（不改变原文，仅影响本行排版宽度/渲染）。 */
  trimTrailingSpaces(): void {
    while (this.items.length > 0 && this.items[this.items.length - 1].isSpace) {
      const last = this.items.pop()!;
      this.width -= last.width;
    }
  }

  isEmpty(): boolean {
    return this.items.length === 0;
  }

  toLine(): LayoutLine {
    return { text: this.items.map((i) => i.text).join(''), width: this.width };
  }
}

/** 仅当整个字素就是单个 ASCII 非空白字符时，才算 ASCII 词的组成单元；
 *  以 ASCII 为基字加组合记号的簇（如 e + U+0301）属于不可拆显示字素。 */
function isAsciiGrapheme(g: string): boolean {
  return g.length === 1 && isAsciiWordChar(g);
}

/** 把一个段落（不含硬换行符）排成若干行。 */
function layoutParagraph(paragraph: string, measure: TextMeasurer, contentWidth: number): LayoutLine[] {
  const graphemes = segmentGraphemes(paragraph);
  const lines: LayoutLine[] = [];
  let cur = new LineBuilder();

  const finishLine = (): void => {
    cur.trimTrailingSpaces();
    lines.push(cur.toLine());
    cur = new LineBuilder();
  };

  let i = 0;
  while (i < graphemes.length) {
    const g = graphemes[i];

    // 空白字素（空格/制表等）：行首丢弃，否则作为可断行的间隙附加
    if (g === ' ' || g === '\t' || g === '\r') {
      if (!cur.isEmpty()) cur.append(g, measure.measure(g), true);
      i += 1;
      continue;
    }

    // ASCII 词：连续 ASCII 非空白字素（每个都是单码元）
    if (isAsciiGrapheme(g)) {
      let j = i;
      const wordChars: string[] = [];
      while (j < graphemes.length && isAsciiGrapheme(graphemes[j])) {
        wordChars.push(graphemes[j]);
        j += 1;
      }
      const word = wordChars.join('');
      const wordWidth = measure.measure(word);

      if (wordWidth <= contentWidth) {
        // 普通 ASCII 词：整体放置；放不下就整词移到下一行（词边界换行）
        if (cur.width + wordWidth <= contentWidth || cur.isEmpty()) {
          cur.append(word, wordWidth);
        } else {
          finishLine();
          cur.append(word, wordWidth);
        }
      } else {
        // 该 ASCII 词自身宽过整行 → 逐字素拆，仍按从左到右尽量装满
        for (const ch of wordChars) {
          const cw = measure.measure(ch);
          if (cur.isEmpty() || cur.width + cw <= contentWidth) {
            cur.append(ch, cw);
          } else {
            finishLine();
            // 单个 ASCII 字素理论上不会宽过整行；极端情况下也强制放置（不拆字素）
            cur.append(ch, cw);
          }
        }
      }
      i = j;
      continue;
    }

    // 其他字素（CJK、组合字符簇、emoji、全角标点等）：每个字素为不可拆原子，贪心填充
    const w = measure.measure(g);
    if (cur.isEmpty() || cur.width + w <= contentWidth) {
      cur.append(g, w);
    } else {
      finishLine();
      cur.append(g, w);
    }
    i += 1;
  }

  if (!cur.isEmpty()) {
    cur.trimTrailingSpaces();
    lines.push(cur.toLine());
  }
  return lines;
}

/** 排版整段字幕文本（含硬换行）。空文本返回 0 行；纯空段落保留为空行。 */
export function layoutText(text: string, measure: TextMeasurer, options: LayoutOptions): LayoutLine[] {
  const paragraphs = text.split('\n');
  const all: LayoutLine[] = [];
  for (const p of paragraphs) {
    if (p.length === 0) {
      all.push({ text: '', width: 0 });
    } else {
      all.push(...layoutParagraph(p, measure, options.contentWidth));
    }
  }
  return all;
}

/** 根据画幅与字幕框设置计算可用文本宽度（逻辑像素）。 */
export function computeContentWidth(settings: DisplaySettings, frameWidth: number): number {
  const boxMaxWidth = frameWidth * (1 - 2 * settings.box.marginXRatio);
  return Math.max(1, boxMaxWidth - 2 * settings.box.paddingX);
}

/** 为一条字幕生成完整排版结果。 */
export function layoutCue(
  cueId: string,
  text: string,
  settings: DisplaySettings,
  frameWidth: number,
  measurer: TextMeasurer,
  fontReady: boolean,
): CueLayout {
  const fontString = buildFontString(settings);
  const contentWidth = computeContentWidth(settings, frameWidth);
  const lineHeight = Math.round(settings.fontSize * settings.lineHeightRatio);
  const lines = layoutText(text, measurer, {
    contentWidth,
    maxLines: settings.maxLines,
    lineHeight,
    fontReady,
    fontString,
  });
  const graphemes = segmentGraphemes(text);
  const maxLineWidth = lines.reduce((m, l) => Math.max(m, l.width), 0);
  return {
    cueId,
    graphemes,
    lines,
    contentWidth,
    maxLineWidth,
    lineHeight,
    lineCount: lines.length,
    overflow: lines.length > settings.maxLines,
    fontReady,
    fontString,
  };
}

/** 供 UI 显示字体来源说明（导出包 measurement 段使用）。 */
export function describeMeasurement(settings: DisplaySettings, fontReady: boolean): {
  engine: 'canvas2d-measureText';
  fontString: string;
  primaryFamily: string;
  fontReady: boolean;
  note: string;
} {
  const opt = getFontOption(settings.fontFamilyId);
  return {
    engine: 'canvas2d-measureText',
    fontString: buildFontString(settings),
    primaryFamily: opt.primaryFamily,
    fontReady,
    note: fontReady
      ? '断行由 Canvas 2D measureText 在所选字体就绪后实测；换字体/重读工程后会重新测量，不承诺跨字体像素完全一致。'
      : '字体尚未就绪，当前为回退字体的临时测量；字体加载完成后会自动重新测量。',
  };
}
