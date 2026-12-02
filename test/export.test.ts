import { describe, expect, it } from 'vitest';
import { buildExportPackage, PACKAGE_FORMAT, PACKAGE_SCHEMA_VERSION } from '../src/core/exportPackage';
import { layoutCue } from '../src/core/layout';
import { createSampleDoc } from '../src/core/sample';
import type { CueLayout, ProjectDoc } from '../src/core/types';

function layoutsFor(doc: ProjectDoc, fontReady = true): Record<string, CueLayout> {
  const measurer = { measure: (t: string) => t.length * 12 }; // 确定性宽度
  const out: Record<string, CueLayout> = {};
  for (const cue of doc.cues) {
    out[cue.id] = layoutCue(cue.id, cue.text, doc.settings, 1920, measurer, fontReady);
  }
  return out;
}

describe('JSON 字幕包', () => {
  it('包格式、修订绑定、原文与显示参数完整', () => {
    const doc = createSampleDoc();
    const pkg = buildExportPackage({ doc, layouts: layoutsFor(doc), fontReady: true, exportedAt: '2026-12-02T00:00:00.000Z' });
    expect(pkg.format).toBe(PACKAGE_FORMAT);
    expect(pkg.schemaVersion).toBe(PACKAGE_SCHEMA_VERSION);
    expect(pkg.revision).toBe(1);
    expect(pkg.revisionId).toBe('rev-1');
    expect(pkg.media?.durationMs).toBe(5000);
    expect(pkg.display.aspect).toBe('16:9');
    expect(pkg.display.frame).toEqual({ width: 1920, height: 1080 });
    expect(pkg.display.fontSize).toBe(46);
    expect(pkg.display.maxLines).toBe(2);
    expect(pkg.display.box.marginXRatio).toBe(doc.settings.box.marginXRatio);
    expect(pkg.timingRule.visibleCondition).toContain('floor(currentTime*1000)');
    expect(pkg.cues.map((c) => [c.id, c.startMs, c.endMs])).toEqual([
      ['cue-A', 0, 1000],
      ['cue-B', 2000, 3000],
    ]);
    expect(pkg.cues[0].text).toBe('A 句：从零毫秒开始');
    expect(pkg.validation.publishable).toBe(true);
    expect(pkg.validation.overflowCueIds).toEqual([]);
    // 断行预览已绑定进包
    expect(pkg.cues[0].layout.lineCount).toBeGreaterThanOrEqual(1);
    expect(pkg.measurement.engine).toBe('canvas2d-measureText');
    expect(pkg.measurement.fontReady).toBe(true);
  });

  it('导出快照与后续编辑解耦：导出期间继续编辑不改变已生成的包', () => {
    const docV1 = createSampleDoc();
    const pkgV1 = buildExportPackage({ doc: docV1, layouts: layoutsFor(docV1), fontReady: true });

    // 模拟导出进行中用户继续编辑：产生修订 2、3
    const docV2: ProjectDoc = {
      ...docV1,
      revision: 2,
      cues: docV1.cues.map((c) => (c.id === 'cue-A' ? { ...c, text: '导出后才改的文字' } : c)),
    };
    const docV3: ProjectDoc = { ...docV2, revision: 3, cues: docV2.cues.filter((c) => c.id !== 'cue-B') };

    // 包仍绑定修订 1 的文字与时间
    expect(pkgV1.revision).toBe(1);
    expect(pkgV1.cues[0].text).toBe('A 句：从零毫秒开始');
    expect(pkgV1.cues).toHaveLength(2);
    expect(docV3.revision).toBe(3);
    expect(docV3.cues).toHaveLength(1);

    // 新修订重新导出反映新状态
    const pkgV3 = buildExportPackage({ doc: docV3, layouts: layoutsFor(docV3), fontReady: true });
    expect(pkgV3.revision).toBe(3);
    expect(pkgV3.cues).toHaveLength(1);
    expect(pkgV3.cues[0].text).toBe('导出后才改的文字');
  });

  it('超最大行数时 publishable=false 并列出超限句（阻止发布）', () => {
    const doc = createSampleDoc();
    const tiny = { ...doc.settings, maxLines: 1 };
    const measurer = { measure: (t: string) => t.length * 200 }; // 很宽 → 每行极少字
    const layouts: Record<string, CueLayout> = {};
    for (const cue of doc.cues) layouts[cue.id] = layoutCue(cue.id, cue.text, tiny, 1920, measurer, true);
    const pkg = buildExportPackage({ doc: { ...doc, settings: tiny }, layouts, fontReady: true });
    expect(pkg.validation.overflowCueIds.length).toBeGreaterThan(0);
    expect(pkg.validation.publishable).toBe(false);
  });

  it('轨道存在重叠时 publishable=false', () => {
    const doc = createSampleDoc();
    const bad: ProjectDoc = {
      ...doc,
      cues: [
        ...doc.cues,
        { id: 'cue-C', startMs: 500, endMs: 1500, text: '重叠句', source: { kind: 'original' } },
      ],
    };
    const pkg = buildExportPackage({ doc: bad, layouts: layoutsFor(bad), fontReady: true });
    expect(pkg.validation.trackIssues.some((i) => i.code === 'overlap')).toBe(true);
    expect(pkg.validation.publishable).toBe(false);
  });

  it('JSON 可序列化且字段稳定（重读后重新测量的前提：原文与显示参数都在）', () => {
    const doc = createSampleDoc();
    const pkg = buildExportPackage({ doc, layouts: layoutsFor(doc), fontReady: false });
    const json = JSON.stringify(pkg);
    const reparsed = JSON.parse(json) as typeof pkg;
    expect(reparsed.cues[1].source).toEqual({ kind: 'original' });
    expect(reparsed.display.box).toEqual(doc.settings.box);
    // 字体未就绪时测量说明如实标注
    expect(reparsed.measurement.fontReady).toBe(false);
    expect(reparsed.measurement.note).toContain('重新测量');
  });
});

describe('导出包同步校准块', () => {
  it('未采用映射：导出原轨，sync.active=false', () => {
    const doc = createSampleDoc();
    const pkg = buildExportPackage({ doc, layouts: layoutsFor(doc), fontReady: true });
    expect(pkg.sync.active).toBe(false);
    expect(pkg.sync.adopted).toBe(false);
    expect(pkg.cues.map((c) => [c.id, c.startMs, c.endMs])).toEqual([
      ['cue-A', 0, 1000],
      ['cue-B', 2000, 3000],
    ]);
    expect(pkg.cues[0].sync).toBeUndefined();
    expect(pkg.validation.publishable).toBe(true);
  });

  it('已采用映射：导出校准后时间、逐句有理数与锚段、sync 块', () => {
    const base = createSampleDoc();
    const doc: ProjectDoc = {
      ...base,
      sync: {
        anchors: [
          { id: 'a0', sourceMs: 0, targetMs: 100 },
          { id: 'a1', sourceMs: 1000, targetMs: 1300 },
          { id: 'a2', sourceMs: 2000, targetMs: 2100 },
          { id: 'a3', sourceMs: 3000, targetMs: 3400 },
        ],
        appliedAnchors: [
          { id: 'a0', sourceMs: 0, targetMs: 100 },
          { id: 'a1', sourceMs: 1000, targetMs: 1300 },
          { id: 'a2', sourceMs: 2000, targetMs: 2100 },
          { id: 'a3', sourceMs: 3000, targetMs: 3400 },
        ],
        adopted: true,
        mediaVersion: 'media:sample-pattern-5000|代码生成时间标记画面-5000ms.webm',
        adoptedRevision: 4,
      },
    };
    const pkg = buildExportPackage({ doc, layouts: layoutsFor(doc), fontReady: true });
    expect(pkg.sync.active).toBe(true);
    expect(pkg.sync.anchors).toHaveLength(4);
    expect(pkg.sync.mappingRevision).toBe(doc.revision);
    expect(pkg.sync.rule.extrapolate).toBe(false);
    // A=[0,1000) → [100,1300)；B=[2000,3000) → [2100,3400)
    expect(pkg.cues.map((c) => [c.id, c.startMs, c.endMs])).toEqual([
      ['cue-A', 100, 1300],
      ['cue-B', 2100, 3400],
    ]);
    expect(pkg.cues[0].sync).toMatchObject({
      sourceStartMs: 0,
      sourceEndMs: 1000,
      startRational: { num: 100, den: 1 },
      endRational: { num: 1300, den: 1 },
      status: 'calibrated',
    });
    expect(pkg.validation.publishable).toBe(true);
  });

  it('锚范围之外存在字幕：待校准阻止发布', () => {
    const base = createSampleDoc();
    const doc: ProjectDoc = {
      ...base,
      // 只有 [0,2000] 的锚范围，B 句源止点 3000 越界
      sync: {
        anchors: [
          { id: 'a0', sourceMs: 0, targetMs: 0 },
          { id: 'a1', sourceMs: 2000, targetMs: 2100 },
        ],
        appliedAnchors: [
          { id: 'a0', sourceMs: 0, targetMs: 0 },
          { id: 'a1', sourceMs: 2000, targetMs: 2100 },
        ],
        adopted: true,
        mediaVersion: 'media:sample-pattern-5000|代码生成时间标记画面-5000ms.webm',
        adoptedRevision: 3,
      },
    };
    const pkg = buildExportPackage({ doc, layouts: layoutsFor(doc), fontReady: true });
    expect(pkg.validation.uncalibratedCueIds).toContain('cue-B');
    expect(pkg.validation.publishable).toBe(false);
    // 未校准句保留原时标，不外推
    expect(pkg.cues.find((c) => c.id === 'cue-B')!.startMs).toBe(2000);
  });

  it('媒体换版后旧映射不生效：sync.active=false，退回原轨', () => {
    const base = createSampleDoc();
    const doc: ProjectDoc = {
      ...base,
      media: { ...base.media!, blobKey: 'media:new-version' },
      sync: {
        anchors: [
          { id: 'a0', sourceMs: 0, targetMs: 100 },
          { id: 'a1', sourceMs: 1000, targetMs: 1300 },
        ],
        appliedAnchors: [
          { id: 'a0', sourceMs: 0, targetMs: 100 },
          { id: 'a1', sourceMs: 1000, targetMs: 1300 },
        ],
        adopted: true,
        mediaVersion: 'media:sample-pattern-5000|代码生成时间标记画面-5000ms.webm',
        adoptedRevision: 4,
      },
    };
    const pkg = buildExportPackage({ doc, layouts: layoutsFor(doc), fontReady: true });
    expect(pkg.sync.active).toBe(false);
    expect(pkg.sync.adopted).toBe(true);
    expect(pkg.cues[0].startMs).toBe(0); // 原轨
  });
});
