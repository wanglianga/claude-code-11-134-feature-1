import { useMemo, useState } from 'react';
import type { ProjectDoc, SyncDoc } from '../core/types';
import type { Cue, Ms } from '../core/types';
import {
  addSyncAnchor,
  buildSyncIndex,
  mapSourceToTarget,
  mapTargetToSource,
  mediaVersionOf,
  removeSyncAnchor,
  resolveTrackSync,
  roundRationalHalfUp,
  updateSyncAnchor,
  type SyncAnchor,
} from '../core/sync';

/** 一段锚点草稿：整数毫秒输入，失焦/回车提交。 */
interface AnchorDraft {
  sourceMs: string;
  targetMs: string;
}

interface SyncPanelProps {
  doc: ProjectDoc;
  /** 当前时刻（媒体毫秒），用于「用当前时刻作为目标」快捷 */
  timeMs: Ms;
  /** 高亮当前正在使用的轨：true=校准轨（已采用且版本一致），false=原轨 */
  calibrationActive: boolean;
  /** 采用/撤销整套映射（进入撤销栈的一次原子提交） */
  onAdopt: (anchors: SyncAnchor[]) => void;
  onRevert: () => void;
  /** 保存候选锚点（不覆盖原字幕时间、不改变采用状态） */
  onSaveCandidateAnchors: (anchors: SyncAnchor[]) => void;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

function parseIntMs(s: string): number | null {
  const t = s.trim();
  if (!/^-?\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isInteger(n) ? n : null;
}

/** 同步校准面板：锚点编辑、双向试算、候选 vs 原轨逐句对比、采用/撤销。 */
export function SyncPanel({
  doc,
  timeMs,
  calibrationActive,
  onAdopt,
  onRevert,
  onSaveCandidateAnchors,
  onToast,
}: SyncPanelProps) {
  const sync: SyncDoc = doc.sync;
  const [collapsed, setCollapsed] = useState(false);
  const [newSrc, setNewSrc] = useState('');
  const [newTgt, setNewTgt] = useState(String(timeMs));
  const [drafts, setDrafts] = useState<Record<string, AnchorDraft>>({});
  const [probeSrc, setProbeSrc] = useState(String(timeMs));
  const [probeTgt, setProbeTgt] = useState('');

  const currentVersion = mediaVersionOf(doc.media ?? null);
  const anchors = sync.anchors as SyncAnchor[];
  const index = useMemo(() => buildSyncIndex(anchors), [anchors]);
  const preview = useMemo(
    () => (anchors.length >= 2 ? resolveTrackSync(doc.cues, anchors, doc.media?.durationMs ?? 0) : null),
    [doc.cues, anchors, doc.media?.durationMs],
  );

  const adoptedButStale = sync.adopted && sync.mediaVersion !== currentVersion;
  const adoptedMismatch = sync.adopted && sync.mediaVersion === currentVersion;

  const draftFor = (a: SyncAnchor): AnchorDraft =>
    drafts[a.id] ?? { sourceMs: String(a.sourceMs), targetMs: String(a.targetMs) };

  const commitAnchorField = (anchor: SyncAnchor, field: 'sourceMs' | 'targetMs', raw: string) => {
    const n = parseIntMs(raw);
    if (n == null) {
      onToast(`锚点 ${anchor.id.slice(-6)} 的${field === 'sourceMs' ? '源' : '目标'}时刻必须是整数毫秒`, 'error');
      return;
    }
    const patch = field === 'sourceMs' ? { sourceMs: n } : { targetMs: n };
    const r = updateSyncAnchor(anchors, anchor.id, patch);
    if (!r.ok) {
      onToast(`无法更新锚点：${r.errors[0] ?? '源与目标都必须严格递增'}`, 'error');
      return;
    }
    onSaveCandidateAnchors(r.anchors);
    // 提交成功后以新值同步草稿（旧值失败时不覆盖，便于用户看到自己输入的值）
    const updated = r.anchors.find((x) => x.id === anchor.id);
    if (updated) {
      setDrafts((d) => ({ ...d, [anchor.id]: { sourceMs: String(updated.sourceMs), targetMs: String(updated.targetMs) } }));
    }
  };

  const addAnchor = () => {
    const s = parseIntMs(newSrc);
    const t = parseIntMs(newTgt);
    if (s == null || t == null) {
      onToast('新锚点的源与目标时刻都必须是整数毫秒', 'error');
      return;
    }
    const r = addSyncAnchor(anchors, { sourceMs: s, targetMs: t });
    if (!r.ok) {
      onToast(`无法添加锚点：${r.error ?? '源与目标都必须严格递增'}`, 'error');
      return;
    }
    onSaveCandidateAnchors(r.anchors);
    setNewSrc('');
    onToast(`已加入候选锚点：源 ${s}ms → 媒体 ${t}ms（尚未采用）`, 'success');
  };

  const deleteAnchor = (id: string) => {
    const r = removeSyncAnchor(anchors, id);
    if (!r.ok) {
      onToast(r.error ?? '删除失败', 'error');
      return;
    }
    onSaveCandidateAnchors(r.anchors);
    onToast('已移除一个候选锚点（撤销可恢复）', 'info');
  };

  const adopt = () => {
    if (anchors.length < 2 || !index.valid) {
      onToast('至少需要 2 个合法且严格递增的锚点才能采用', 'error');
      return;
    }
    if (!doc.media) {
      onToast('请先载入媒体再采用同步映射（映射需绑定媒体版本）', 'error');
      return;
    }
    const uncal = preview?.uncalibratedCueIds ?? [];
    if (uncal.length > 0) {
      onToast(`还有 ${uncal.length} 条字幕在锚范围之外（待校准），采用后仍会阻止发布；请补锚点或用「不外推」规则确认`, 'error');
    }
    onAdopt([...anchors]);
  };

  // 双向试算
  const probe = useMemo(() => {
    if (anchors.length < 2 || !index.valid) return null;
    const s = parseIntMs(probeSrc);
    const t = parseIntMs(probeTgt);
    return {
      source: s == null ? null : mapSourceToTarget(index, s),
      target: t == null ? null : mapTargetToSource(index, t),
      sourceMs: s,
      targetMs: t,
    };
  }, [index, anchors.length, probeSrc, probeTgt]);

  return (
    <div className="panel sync-panel" data-testid="sync-panel">
      <div className="panel-title-row">
        <h3>
          同步校准
          <span className={`sync-status ${calibrationActive ? 'active' : 'original'}`} data-testid="sync-status">
            {calibrationActive ? '高亮/画布/导出 = 校准轨' : '高亮/画布/导出 = 原轨'}
          </span>
        </h3>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          data-testid="sync-collapse"
          onClick={() => setCollapsed((c) => !c)}
        >
          {collapsed ? '展开' : '收起'}
        </button>
      </div>

      {collapsed ? (
        <p className="muted sync-summary" data-testid="sync-summary">
          锚点 {anchors.length} 个 · {sync.adopted ? (adoptedButStale ? '已采用但媒体已换版（过期）' : '已采用') : '候选未采用'}
          {preview ? ` · 待校准 ${preview.uncalibratedCueIds.length} 条` : ''}
        </p>
      ) : (
        <>
          <p className="sync-lead">
            字幕源自带另一剪辑版本的时间；开头对齐而后段漂移时，用<strong>成对整数毫秒锚点</strong>做分段线性映射。
            源/目标都<strong>严格递增</strong>，区间内按比例映射，发布时非负四舍五入、中点进 1；
            <strong>锚范围之外不外推</strong>（相关字幕标待校准并禁止发布）。
          </p>

          {adoptedButStale && (
            <div className="sync-warn" data-testid="sync-stale">
              ⚠ 已采用的映射绑定媒体版本「{sync.mediaVersion}」，当前媒体为「{currentVersion}」——旧映射已过期，
              高亮与导出已退回原轨。请重新校准或撤销。
            </div>
          )}

          <div className="sync-section-label">锚点（按源时刻升序，至少 2 个）</div>
          {anchors.length === 0 && <p className="muted">尚无锚点。添加第一个锚点（通常源 0 → 媒体 0）与第二个锚点即可形成映射区间。</p>}
          <div className="anchor-list" data-testid="anchor-list">
            {anchors.map((a, i) => {
              const d = draftFor(a);
              return (
                <div className="anchor-row" key={a.id} data-testid="anchor-row" data-anchor-id={a.id}>
                  <span className="anchor-idx">#{i}</span>
                  <label className="anchor-field">
                    <span>源 ms</span>
                    <input
                      type="number"
                      step={1}
                      className="mono"
                      data-testid={`anchor-source-${a.id}`}
                      value={d.sourceMs}
                      onChange={(e) => setDrafts((p) => ({ ...p, [a.id]: { ...d, sourceMs: e.target.value } }))}
                      onBlur={(e) => commitAnchorField(a, 'sourceMs', e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                    />
                  </label>
                  <span className="anchor-arrow">→</span>
                  <label className="anchor-field">
                    <span>媒体 ms</span>
                    <input
                      type="number"
                      step={1}
                      className="mono"
                      data-testid={`anchor-target-${a.id}`}
                      value={d.targetMs}
                      onChange={(e) => setDrafts((p) => ({ ...p, [a.id]: { ...d, targetMs: e.target.value } }))}
                      onBlur={(e) => commitAnchorField(a, 'targetMs', e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    title="把当前媒体时刻填入此锚点的目标并提交为候选"
                    onClick={() => {
                      setDrafts((p) => ({ ...p, [a.id]: { ...d, targetMs: String(timeMs) } }));
                      commitAnchorField(a, 'targetMs', String(timeMs));
                    }}
                  >
                    用当前时刻
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-danger"
                    data-testid={`anchor-delete-${a.id}`}
                    onClick={() => deleteAnchor(a.id)}
                    title="移除该候选锚点"
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>

          {index.errors.length > 0 && (
            <div className="sync-errors" data-testid="sync-anchor-errors">
              {index.errors.map((e) => (
                <span key={e} className="field-error">• {e}</span>
              ))}
            </div>
          )}

          <div className="anchor-add" data-testid="anchor-add">
            <label className="anchor-field">
              <span>新源 ms</span>
              <input
                type="number"
                step={1}
                className="mono"
                data-testid="new-anchor-source"
                value={newSrc}
                placeholder="例如 1000"
                onChange={(e) => setNewSrc(e.target.value)}
              />
            </label>
            <span className="anchor-arrow">→</span>
            <label className="anchor-field">
              <span>新媒体 ms</span>
              <input
                type="number"
                step={1}
                className="mono"
                data-testid="new-anchor-target"
                value={newTgt}
                onChange={(e) => setNewTgt(e.target.value)}
              />
            </label>
            <button type="button" className="btn btn-secondary btn-sm" data-testid="btn-add-anchor" onClick={addAnchor}>
              ＋ 添加锚点
            </button>
          </div>

          {/* 双向试算 */}
          <div className="sync-section-label">双向试算（源句 ↔ 媒体互相定位）</div>
          <div className="sync-probe" data-testid="sync-probe">
            <label className="anchor-field">
              <span>源 ms</span>
              <input
                type="number"
                step={1}
                className="mono"
                data-testid="probe-source"
                value={probeSrc}
                onChange={(e) => setProbeSrc(e.target.value)}
              />
            </label>
            <span className="sync-probe-out" data-testid="probe-source-result">
              {!probe
                ? '—'
                : !probe.source
                ? '需整数'
                : probe.source.ok
                ? `→ 媒体 ${probe.source.roundedMs}ms（${probe.source.rational!.num}/${probe.source.rational!.den}，锚段 ${probe.source.segment?.index}）`
                : probe.source.reason === 'before-range'
                ? '锚范围之前（不外推）'
                : probe.source.reason === 'after-range'
                ? '锚范围之后（不外推）'
                : '不可映射'}
            </span>
            <label className="anchor-field">
              <span>媒体 ms</span>
              <input
                type="number"
                step={1}
                className="mono"
                data-testid="probe-target"
                value={probeTgt}
                onChange={(e) => setProbeTgt(e.target.value)}
              />
            </label>
            <span className="sync-probe-out" data-testid="probe-target-result">
              {!probe
                ? '—'
                : !probe.target
                ? '需整数'
                : probe.target.ok
                ? `→ 源 ${probe.target.roundedMs}ms（锚段 ${probe.target.segment?.index}）`
                : probe.target.reason === 'before-range'
                ? '锚范围之前（不外推）'
                : probe.target.reason === 'after-range'
                ? '锚范围之后（不外推）'
                : '不可映射'}
            </span>
          </div>

          <div className="sync-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-testid="btn-adopt-sync"
              disabled={anchors.length < 2 || !index.valid || !doc.media}
              onClick={adopt}
            >
              ⤵ 采用整套映射（应用校准轨）
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              data-testid="btn-revert-sync"
              disabled={!sync.adopted && anchors.length === 0}
              onClick={onRevert}
            >
              ↺ 撤销采用（恢复原轨）
            </button>
            {adoptedMismatch && <span className="sync-flag">已采用 · 版本一致</span>}
          </div>

          {/* 候选 vs 原轨逐句对比 */}
          <div className="sync-section-label">候选映射 vs 原字幕时间（采用前逐句对比）</div>
          {!preview ? (
            <p className="muted">至少需要 2 个合法锚点才能预览映射。</p>
          ) : (
            <div className="preview-table-wrap">
              <table className="preview-table sync-compare" data-testid="sync-compare">
                <thead>
                  <tr>
                    <th>字幕</th>
                    <th>原轨（源时间）</th>
                    <th>校准轨（媒体时间）</th>
                    <th>锚段</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {doc.cues.map((cue: Cue) => {
                    const m = preview.pointMappings[cue.id];
                    const ok = m?.status === 'calibrated';
                    const segLabel =
                      ok && m.startSegment && m.endSegment
                        ? m.startSegment.index === m.endSegment.index
                          ? `#${m.startSegment.index}`
                          : `#${m.startSegment.index}→#${m.endSegment.index}`
                        : '—';
                    return (
                      <tr key={cue.id} data-testid="sync-compare-row" data-cue-id={cue.id} className={ok ? '' : 'row-linked'}>
                        <td className="preview-text" title={cue.text}>{cue.text.replace(/\n/g, ' ⏎ ').slice(0, 18) || cue.id}</td>
                        <td className="mono">{cue.startMs}–{cue.endMs}</td>
                        <td className="mono new-time" data-testid={`sync-new-${cue.id}`}>
                          {ok ? `${m.mappedStartMs}–${m.mappedEndMs}` : '原样（不外推）'}
                        </td>
                        <td className="mono">{segLabel}</td>
                        <td>
                          {ok ? (
                            <span className="tag tag-primary">已校准</span>
                          ) : (
                            <span className="tag tag-warn">待校准</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {preview && preview.issues.length > 0 && (
            <div className="sync-issues" data-testid="sync-issues">
              {preview.issues.slice(0, 8).map((it, i) => (
                <span key={`${it.code}-${i}-${it.cueId ?? ''}`} className="field-error">
                  • [{it.code}] {it.message}
                </span>
              ))}
            </div>
          )}
          {preview && (
            <p className="sync-summary" data-testid="sync-publish-summary">
              待校准 {preview.uncalibratedCueIds.length} 条 · 阻断问题 {preview.issues.length} 条 →
              <strong className={preview.publishable ? 'ok-text' : 'error-text'}>
                {preview.publishable ? '可发布校准轨' : '不可发布（需修正）'}
              </strong>
            </p>
          )}

          <p className="sync-note">
            取整示例：<span className="mono">{roundRationalHalfUp({ num: 5, den: 2 })}</span>（2.5→3，中点进 1）。
            锚点拖动/编辑只生成<strong>候选</strong>，采用后保留原字幕时间供对比；整套映射的采用与撤销均为一次可撤销提交。
          </p>
        </>
      )}
    </div>
  );
}
