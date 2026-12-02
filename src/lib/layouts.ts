/** 共享 Canvas 测量器与按文档计算布局（UI 实时预览与导出共用同一测量路径）。 */
import type { CueLayout, ProjectDoc } from '../core/types';
import { FRAME_SIZES, buildFontString } from '../core/types';
import { layoutCue } from '../core/layout';
import { createOffscreenMeasurer } from '../core/testPattern';

type SharedMeasurer = ReturnType<typeof createOffscreenMeasurer>;
let shared: SharedMeasurer | null = null;

export function getSharedMeasurer(): SharedMeasurer {
  if (!shared) shared = createOffscreenMeasurer();
  return shared;
}

/** 用当前共享 canvas 上下文对整份文档做实测布局。 */
export function computeLayouts(doc: ProjectDoc, fontReady: boolean): Record<string, CueLayout> {
  const { ctx, measurer } = getSharedMeasurer();
  ctx.font = buildFontString(doc.settings);
  const frame = FRAME_SIZES[doc.settings.aspect] ?? FRAME_SIZES['16:9'];
  const out: Record<string, CueLayout> = {};
  for (const cue of doc.cues) {
    out[cue.id] = layoutCue(cue.id, cue.text, doc.settings, frame.width, measurer, fontReady);
  }
  return out;
}
