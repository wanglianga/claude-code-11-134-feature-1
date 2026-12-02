/** 题目规范样例工程：媒体长 5000ms，A=[0,1000)、B=[2000,3000)。 */
import type { ProjectDoc } from './types';
import { DEFAULT_SETTINGS, createEmptySyncDoc } from './types';

export const SAMPLE_MEDIA_DURATION_MS = 5000;
export const SAMPLE_BLOB_KEY = 'media:sample-pattern-5000';

export function createSampleDoc(): ProjectDoc {
  const now = Date.now();
  return {
    id: 'project-sample-ab-5000',
    name: '规范示例 · A/B 拖动 5000ms',
    media: {
      name: '代码生成时间标记画面-5000ms.webm',
      durationMs: SAMPLE_MEDIA_DURATION_MS,
      kind: 'sample',
      blobKey: SAMPLE_BLOB_KEY,
      mime: 'video/webm',
      width: 1280,
      height: 720,
    },
    settings: { ...DEFAULT_SETTINGS, box: { ...DEFAULT_SETTINGS.box } },
    cues: [
      {
        id: 'cue-A',
        startMs: 0,
        endMs: 1000,
        text: 'A 句：从零毫秒开始',
        source: { kind: 'original' },
      },
      {
        id: 'cue-B',
        startMs: 2000,
        endMs: 3000,
        text: 'B 句：两秒位置的标记',
        source: { kind: 'original' },
      },
    ],
    sync: createEmptySyncDoc(),
    revision: 1,
    updatedAt: now,
  };
}

/** 空白工程（导入视频后使用）。 */
export function createEmptyDoc(name = '未命名工程'): ProjectDoc {
  return {
    id: `project-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    name,
    media: null,
    settings: { ...DEFAULT_SETTINGS, box: { ...DEFAULT_SETTINGS.box } },
    cues: [],
    sync: createEmptySyncDoc(),
    revision: 1,
    updatedAt: Date.now(),
  };
}

/**
 * 同步校准演示工程：模拟「字幕来自另一剪辑版本，开头对齐而后半段漂移」。
 *
 * 题目给出的分段映射示例：
 *   - 锚 a0: 源 0 → 媒体 100
 *   - 锚 a1: 源 1000 → 媒体 1300
 *     第一段 [0→1000] 映射到 [100→1300]：源 500 → 媒体 700。
 *   - 锚 a2: 源 2000 → 媒体 2100（第二段比例不同）
 *     第二段 [1000→2000] 映射到 [1300→2100]：源 1500 → 媒体 1700；反向 1700 → 1500。
 *
 * 源轨（另一剪辑版本的时间，全部落在锚范围 [0, 2000] 内）：
 *   S1=[0,400) S2=[400,900) S3=[900,1600) S4=[1600,2000)
 * 采用后（a0..a2）：
 *   - S1 → [100? 取整]  源 0→100、源 400→ (100 + 400*1.2=580) ⇒ [100,580)
 *   - S2 → 源 400→580、源 900→ 100+900*1.2=1180 ⇒ [580,1180)
 *   - S3 跨段：源 900→1180、源 1600→ 1300+600*0.8=1780 ⇒ [1180,1780)
 *   - S4 跨段：源 1600→1780、源 2000→2100 ⇒ [1780,2100)
 * 四句仍有正时长、互不重叠，且全部在锚范围内 → 可发布。
 */
export function createSyncSampleDoc(): ProjectDoc {
  const doc = createEmptyDoc('同步校准示例 · 分段锚点');
  doc.id = 'project-sync-sample';
  doc.media = {
    name: '代码生成时间标记画面-5000ms.webm',
    durationMs: SAMPLE_MEDIA_DURATION_MS,
    kind: 'sample',
    blobKey: SAMPLE_BLOB_KEY,
    mime: 'video/webm',
    width: 1280,
    height: 720,
  };
  doc.cues = [
    { id: 'cue-S1', startMs: 0, endMs: 400, text: 'S1 本在 0–400ms', source: { kind: 'original' } },
    { id: 'cue-S2', startMs: 400, endMs: 900, text: 'S2 本在 400–900ms', source: { kind: 'original' } },
    { id: 'cue-S3', startMs: 900, endMs: 1600, text: 'S3 本在 900–1600ms', source: { kind: 'original' } },
    { id: 'cue-S4', startMs: 1600, endMs: 2000, text: 'S4 本在 1600–2000ms', source: { kind: 'original' } },
  ];
  doc.sync = {
    anchors: [
      { id: 'anchor-a', sourceMs: 0, targetMs: 100 },
      { id: 'anchor-b', sourceMs: 1000, targetMs: 1300 },
      { id: 'anchor-c', sourceMs: 2000, targetMs: 2100 },
    ],
    appliedAnchors: [],
    adopted: false,
    mediaVersion: '__none__',
    adoptedRevision: 0,
  };
  return doc;
}
