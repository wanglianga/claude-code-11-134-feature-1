/**
 * 字幕工作台核心领域类型。
 * 所有时间一律使用「整数毫秒」；媒体时间来源固定为
 * Math.floor(HTMLMediaElement.currentTime * 1000)。
 */

export type Ms = number;

/** 画幅（字幕 Canvas 的逻辑坐标系比例） */
export type AspectRatioId = '16:9' | '9:16' | '1:1' | '4:3' | '21:9';

export interface FrameSize {
  width: number;
  height: number;
}

export const FRAME_SIZES: Record<AspectRatioId, FrameSize> = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:3': { width: 1440, height: 1080 },
  '21:9': { width: 2520, height: 1080 },
};

export type BoxAlign = 'bottom' | 'top' | 'middle';

/** 字幕框 / 文字显示参数（全部由用户给定，随工程与导出包保存） */
export interface BoxStyle {
  /** 字幕框左右边距占画幅宽度的比例（0..0.45） */
  marginXRatio: number;
  /** 底部对齐时，框底边距占画幅高度的比例 */
  bottomRatio: number;
  /** 顶部对齐时，框顶边距占画幅高度的比例 */
  topRatio: number;
  align: BoxAlign;
  /** 框内左右内边距（逻辑像素） */
  paddingX: number;
  /** 框内上下内边距（逻辑像素） */
  paddingY: number;
  /** 框背景颜色（hex） */
  background: string;
  /** 框背景不透明度 0..1 */
  bgOpacity: number;
  /** 框圆角（逻辑像素） */
  radius: number;
  /** 文字颜色 */
  color: string;
  /** 是否启用文字阴影（提升可读性） */
  shadow: boolean;
}

export interface DisplaySettings {
  aspect: AspectRatioId;
  /** 对应 FONT_OPTIONS 的 id */
  fontFamilyId: string;
  /** 字号（逻辑像素，坐标系见 FRAME_SIZES） */
  fontSize: number;
  /** 最大显示行数；超过即报超限并阻止发布 */
  maxLines: number;
  /** 行高相对字号的倍数 */
  lineHeightRatio: number;
  box: BoxStyle;
}

/** 字幕来源关系：拆分出的子句保留 parent/root；合并记录两个原文句 */
export type CueSource =
  | { kind: 'original' }
  | {
      kind: 'split';
      parentId: string;
      rootId: string;
      /** 拆分时刻（严格内部整数毫秒） */
      splitTimeMs: Ms;
      /** 拆分所在的字素边界索引（左段字素个数） */
      graphemeIndex: number;
    }
  | { kind: 'merge'; childIds: string[] };

export interface Cue {
  id: string;
  /** 入点（含），整数毫秒，>= 0 */
  startMs: Ms;
  /** 出点（不含），整数毫秒，> startMs */
  endMs: Ms;
  /** 原文；合并句以 '\n' 连接两段原文，绝不丢弃字符 */
  text: string;
  source: CueSource;
}

export type MediaKind = 'generated-pattern' | 'imported' | 'sample';

export interface MediaInfo {
  name: string;
  /** 媒体实际时长（毫秒，来自 loadedmetadata）；未知为 0 */
  durationMs: Ms;
  kind: MediaKind;
  /** IndexedDB media store 中的 blob key */
  blobKey?: string;
  mime?: string;
  width?: number;
  height?: number;
}

/** 一个已恢复/编辑中的工程文档；revision 每完成一次原子提交 +1 */
export interface ProjectDoc {
  id: string;
  name: string;
  media: MediaInfo | null;
  settings: DisplaySettings;
  /** 单条字幕轨；始终按 startMs 升序，区间互不重叠，相邻端点允许 */
  cues: Cue[];
  /**
   * 片段级同步校准（源字幕时间 → 当前媒体时间）。
   * 采用前只作为候选（adopted=false），绝不覆盖原轨时间；
   * 采用时记录 mediaVersion，媒体换版后映射即过期。
   */
  sync: SyncDoc;
  revision: number;
  updatedAt: number;
}

/** 一对同步锚点的持久形态（与 core/sync 的 SyncAnchor 同构，避免循环依赖重复定义）。 */
export interface StoredSyncAnchor {
  id: string;
  sourceMs: Ms;
  targetMs: Ms;
}

/** 工程内保存的同步校准状态。 */
export interface SyncDoc {
  /** 候选锚点（用户正在编辑/拖动的成对整数毫秒锚点），按源时刻升序 */
  anchors: StoredSyncAnchor[];
  /** 采用时的锚点快照：只有它参与高亮/画布/导出；候选编辑不静默改变它 */
  appliedAnchors: StoredSyncAnchor[];
  /** 是否已被用户「采用」：only adopted 的映射影响高亮/画布/导出 */
  adopted: boolean;
  /** 采用时的媒体版本（blobKey|name）；媒体换版后与当前不一致即过期 */
  mediaVersion: string;
  /** 采用时绑定的已确认修订号，便于与导出对账 */
  adoptedRevision: number;
}

export function createEmptySyncDoc(): SyncDoc {
  return { anchors: [], appliedAnchors: [], adopted: false, mediaVersion: '__none__', adoptedRevision: 0 };
}

/** 文档副本（深拷贝 sync 锚点数组，避免撤销栈共享可变对象）。 */
export function cloneSyncDoc(sync: SyncDoc): SyncDoc {
  return {
    anchors: sync.anchors.map((a) => ({ ...a })),
    appliedAnchors: sync.appliedAnchors.map((a) => ({ ...a })),
    adopted: sync.adopted,
    mediaVersion: sync.mediaVersion,
    adoptedRevision: sync.adoptedRevision,
  };
}

/** 兼容旧存储：补齐缺失的 sync 字段（旧工程没有同步校准）。 */
export function normalizeProjectDoc(doc: ProjectDoc): ProjectDoc {
  const raw = doc.sync as Partial<SyncDoc> | undefined;
  const sync: SyncDoc = {
    anchors: raw?.anchors ?? [],
    appliedAnchors: raw?.appliedAnchors ?? [],
    adopted: raw?.adopted ?? false,
    mediaVersion: raw?.mediaVersion ?? '__none__',
    adoptedRevision: raw?.adoptedRevision ?? 0,
  };
  return { ...doc, sync };
}

/** 断行后的一行（文本为字素拼接结果，宽度为实际测量值） */
export interface LayoutLine {
  text: string;
  width: number;
}

export interface CueLayout {
  cueId: string;
  /** 字素数组（Intl.Segmenter grapheme） */
  graphemes: string[];
  lines: LayoutLine[];
  /** 排版可用文本宽度（逻辑像素） */
  contentWidth: number;
  /** 最宽行宽度 */
  maxLineWidth: number;
  lineHeight: number;
  lineCount: number;
  /** lineCount > maxLines */
  overflow: boolean;
  /** 测量时字体是否已就绪（false 表示用回退字体的临时测量） */
  fontReady: boolean;
  /** 实际用于测量的 canvas font 字符串 */
  fontString: string;
}

export const DEFAULT_SETTINGS: DisplaySettings = {
  aspect: '16:9',
  fontFamilyId: 'noto-sans-sc',
  fontSize: 46,
  maxLines: 2,
  lineHeightRatio: 1.4,
  box: {
    marginXRatio: 0.06,
    bottomRatio: 0.06,
    topRatio: 0.08,
    align: 'bottom',
    paddingX: 28,
    paddingY: 14,
    background: '#000000',
    bgOpacity: 0.55,
    radius: 16,
    color: '#ffffff',
    shadow: true,
  },
};

export interface FontOption {
  id: string;
  label: string;
  /** CSS/canvas font-family 栈 */
  stack: string;
  /** 首选家族名（用于 document.fonts.load 触发加载） */
  primaryFamily: string;
  /** 是否由本工程内置字体提供（@fontsource） */
  bundled: boolean;
}

export const FONT_OPTIONS: FontOption[] = [
  {
    id: 'noto-sans-sc',
    label: '思源黑体 Noto Sans SC（内置）',
    primaryFamily: '"Noto Sans SC"',
    stack:
      '"Noto Sans SC", "Noto Sans CJK SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
    bundled: true,
  },
  {
    id: 'system-sans',
    label: '系统黑体（无衬线）',
    primaryFamily: 'system-ui',
    stack: 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
    bundled: false,
  },
  {
    id: 'system-serif',
    label: '系统宋体（衬线）',
    primaryFamily: '"Noto Serif CJK SC"',
    stack: '"Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", "SimSun", "Times New Roman", serif',
    bundled: false,
  },
  {
    id: 'mono',
    label: '等宽字体',
    primaryFamily: 'Consolas',
    stack: '"JetBrains Mono", "SFMono-Regular", Consolas, "Liberation Mono", "Noto Sans Mono CJK SC", monospace',
    bundled: false,
  },
];

export function getFontOption(id: string): FontOption {
  return FONT_OPTIONS.find((f) => f.id === id) ?? FONT_OPTIONS[0];
}

/** 生成 canvas/CSS 共用的 font  shorthand（坐标系统逻辑像素） */
export function buildFontString(settings: DisplaySettings, weight = 500): string {
  const font = getFontOption(settings.fontFamilyId);
  return `${weight} ${settings.fontSize}px ${font.stack}`;
}
