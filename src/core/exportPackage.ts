/**
 * 本题规定的 JSON 字幕包（subtitle-package/v1）。
 * 文字、整数毫秒时间、断行预览与导出包绑定同一个已确认修订：
 * 导出函数只接收调用时刻捕获的文档快照与据此实测的布局，
 * 导出期间用户继续编辑产生的新修订不会进入该包。
 */
import type { Cue, CueLayout, ProjectDoc } from './types';
import { FRAME_SIZES } from './types';
import { describeMeasurement } from './layout';
import { validateTrack } from './time';
import {
  mediaVersionOf,
  resolveTrackSync,
  type Rational,
  type SyncAnchor,
  type SyncIssue,
} from './sync';

export const PACKAGE_FORMAT = 'cc-subtitle-workbench/package';
export const PACKAGE_SCHEMA_VERSION = 1;

export interface ExportCue {
  id: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  /** 原文（合并句保留 '\n' 硬换行；拆分句保留字素切分后的原文片段） */
  text: string;
  source: Cue['source'];
  /** 若本句经过同步校准，给出源时间、取整前有理数与所用锚段；未校准时缺省 */
  sync?: {
    sourceStartMs: number;
    sourceEndMs: number;
    startRational: Rational;
    endRational: Rational;
    startSegment: number;
    endSegment: number;
    status: 'calibrated';
  };
  layout: {
    lineCount: number;
    maxLines: number;
    overflow: boolean;
    lines: Array<{ text: string; widthPx: number }>;
  };
}

/** 导出包中的同步校准块：锚点、媒体版本、是否采用、逐句映射与问题。 */
export interface ExportSyncBlock {
  /** 导出时为 adopted 且版本一致 */
  active: boolean;
  adopted: boolean;
  /** 采用/当前绑定的媒体版本 */
  mediaVersion: string;
  /** 采用时绑定的修订号 */
  adoptedRevision: number;
  /** 使用的锚点（成对整数毫秒） */
  anchors: SyncAnchor[];
  /** 渲染与导出所用时间来自本映射版本（同一 revisionsnapshot） */
  mappingRevision: number;
  rule: {
    kind: 'piecewise-linear-source-to-media';
    anchorsStrictlyIncreasing: true;
    unit: 'integer-ms';
    rounding: 'non-negative-half-up';
    extrapolate: false;
  };
  uncalibratedCueIds: string[];
  issues: SyncIssue[];
}

export interface SubtitlePackage {
  format: typeof PACKAGE_FORMAT;
  schemaVersion: number;
  revisionId: string;
  revision: number;
  exportedAt: string;
  media: ProjectDoc['media'];
  display: {
    aspect: string;
    frame: { width: number; height: number };
    fontFamilyId: string;
    fontString: string;
    fontSize: number;
    maxLines: number;
    lineHeightRatio: number;
    box: ProjectDoc['settings']['box'];
  };
  measurement: ReturnType<typeof describeMeasurement>;
  timingRule: {
    unit: 'integer-ms';
    visibleCondition: 'startMs <= floor(currentTime*1000) < endMs';
    trackCount: 1;
    overlapAllowed: false;
    adjacentEndpointsAllowed: true;
  };
  cues: ExportCue[];
  /** 同步校准块：仅在已采用映射时 active=true，且导出的 cues 时间即校准后时间 */
  sync: ExportSyncBlock;
  validation: {
    trackIssues: ReturnType<typeof validateTrack>;
    overflowCueIds: string[];
    /** 待校准句（锚范围之外）—非空即禁止发布 */
    uncalibratedCueIds: string[];
    /** 同步映射问题（越界/零长/相撞/超媒体/锚点非法） */
    syncIssues: SyncIssue[];
    publishable: boolean;
  };
}

export interface BuildPackageInput {
  doc: ProjectDoc;
  layouts: Record<string, CueLayout>;
  fontReady: boolean;
  exportedAt?: string;
}

export function buildExportPackage(input: BuildPackageInput): SubtitlePackage {
  const { doc, layouts, fontReady } = input;
  const frameSize = FRAME_SIZES[doc.settings.aspect] ?? FRAME_SIZES['16:9'];

  // 同步校准：仅当映射已采用且媒体版本一致时，导出时间才来自校准轨；
  // 否则导出原轨，并如实标注（unadopted / stale / invalid）。
  const currentVersion = mediaVersionOf(doc.media ?? null);
  const syncAdopted = doc.sync?.adopted === true && doc.sync.mediaVersion === currentVersion;
  const appliedAnchors = (doc.sync?.appliedAnchors?.length ? doc.sync.appliedAnchors : doc.sync?.anchors) ?? [];
  const hasAnchors = appliedAnchors.length > 0;
  const resolution =
    syncAdopted && hasAnchors ? resolveTrackSync(doc.cues, appliedAnchors, doc.media?.durationMs ?? 0) : null;
  const effectiveCues: Cue[] = resolution ? resolution.calibratedCues : doc.cues;

  const trackIssues = validateTrack(effectiveCues, doc.media?.durationMs ?? 0);
  const overflowCueIds = effectiveCues.filter((c) => layouts[c.id]?.overflow).map((c) => c.id);
  const uncalibratedCueIds = resolution ? resolution.uncalibratedCueIds.slice() : [];
  const syncIssues = resolution ? resolution.issues.slice() : [];
  const syncBlocksPublish = resolution ? !resolution.publishable : false;
  const publishable =
    trackIssues.length === 0 && overflowCueIds.length === 0 && uncalibratedCueIds.length === 0 && !syncBlocksPublish;

  const syncBlock: ExportSyncBlock = {
    active: resolution !== null,
    adopted: doc.sync?.adopted === true,
    mediaVersion: doc.sync?.mediaVersion ?? '__none__',
    adoptedRevision: doc.sync?.adoptedRevision ?? 0,
    anchors: appliedAnchors.map((a) => ({ ...a })),
    mappingRevision: doc.revision,
    rule: {
      kind: 'piecewise-linear-source-to-media',
      anchorsStrictlyIncreasing: true,
      unit: 'integer-ms',
      rounding: 'non-negative-half-up',
      extrapolate: false,
    },
    uncalibratedCueIds,
    issues: syncIssues,
  };

  const pkg: SubtitlePackage = {
    format: PACKAGE_FORMAT,
    schemaVersion: PACKAGE_SCHEMA_VERSION,
    revisionId: `rev-${doc.revision}`,
    revision: doc.revision,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    media: doc.media ? { ...doc.media } : null,
    display: {
      aspect: doc.settings.aspect,
      frame: frameSize,
      fontFamilyId: doc.settings.fontFamilyId,
      fontString: layouts[doc.cues[0]?.id ?? '']?.fontString ?? '',
      fontSize: doc.settings.fontSize,
      maxLines: doc.settings.maxLines,
      lineHeightRatio: doc.settings.lineHeightRatio,
      box: { ...doc.settings.box },
    },
    measurement: describeMeasurement(doc.settings, fontReady),
    timingRule: {
      unit: 'integer-ms',
      visibleCondition: 'startMs <= floor(currentTime*1000) < endMs',
      trackCount: 1,
      overlapAllowed: false,
      adjacentEndpointsAllowed: true,
    },
    cues: effectiveCues.map((cue) => {
      const layout = layouts[cue.id];
      const m = resolution?.pointMappings[cue.id];
      const sync =
        m && m.status === 'calibrated' && m.startRational && m.endRational && m.startSegment && m.endSegment
          ? {
              sourceStartMs: doc.cues.find((c) => c.id === cue.id)?.startMs ?? cue.startMs,
              sourceEndMs: doc.cues.find((c) => c.id === cue.id)?.endMs ?? cue.endMs,
              startRational: m.startRational,
              endRational: m.endRational,
              startSegment: m.startSegment.index,
              endSegment: m.endSegment.index,
              status: 'calibrated' as const,
            }
          : undefined;
      return {
        id: cue.id,
        startMs: cue.startMs,
        endMs: cue.endMs,
        durationMs: cue.endMs - cue.startMs,
        text: cue.text,
        source: cue.source,
        ...(sync ? { sync } : {}),
        layout: {
          lineCount: layout?.lineCount ?? 0,
          maxLines: doc.settings.maxLines,
          overflow: layout?.overflow ?? false,
          lines: (layout?.lines ?? []).map((l) => ({ text: l.text, widthPx: Math.round(l.width * 100) / 100 })),
        },
      };
    }),
    sync: syncBlock,
    validation: { trackIssues, overflowCueIds, uncalibratedCueIds, syncIssues, publishable },
  };
  return pkg;
}

/** 触发浏览器下载 JSON 包。 */
export function downloadPackage(pkg: SubtitlePackage, filename?: string): void {
  const json = JSON.stringify(pkg, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? `subtitle-package-rev${pkg.revision}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
