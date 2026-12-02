import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectDoc } from '../core/types';
import { DEFAULT_SETTINGS, FRAME_SIZES } from '../core/types';
import { visibleCueAt } from '../core/time';
import type { PlayerController } from '../hooks/usePlayer';
import type { Cue, CueLayout } from '../core/types';
import { SubtitleCanvas } from './SubtitleCanvas';

interface PlayerStageProps {
  player: PlayerController;
  doc: ProjectDoc | null;
  /** 当前应显示的字幕轨（校准可用时为校准轨，否则原轨）；高亮与导出取同一版本 */
  cues: Cue[];
  layouts: Record<string, CueLayout>;
  mediaUrl: string | null;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 计算 object-fit:contain 下视频画面在舞台内的实际矩形。 */
export function containRect(stageW: number, stageH: number, videoW: number, videoH: number): Rect {
  if (stageW <= 0 || stageH <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  if (videoW <= 0 || videoH <= 0) return { x: 0, y: 0, width: stageW, height: stageH };
  const scale = Math.min(stageW / videoW, stageH / videoH);
  const width = videoW * scale;
  const height = videoH * scale;
  return { x: (stageW - width) / 2, y: (stageH - height) / 2, width, height };
}

export function PlayerStage({ player, doc, cues, layouts, mediaUrl }: PlayerStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [videoSize, setVideoSize] = useState({ width: 0, height: 0 });

  const settings = doc?.settings ?? DEFAULT_SETTINGS;
  const frame = FRAME_SIZES[settings.aspect] ?? FRAME_SIZES['16:9'];

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      setStageSize({ width: r.width, height: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const v = player.videoRef.current;
    if (!v) return;
    const onMeta = () => setVideoSize({ width: v.videoWidth || 0, height: v.videoHeight || 0 });
    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('resize', onMeta);
    return () => {
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('resize', onMeta);
    };
  }, [player.videoRef]);

  // 新媒体 URL 载入后显式 load，确保 src 切换生效
  useEffect(() => {
    const v = player.videoRef.current;
    if (v && mediaUrl) v.load();
  }, [mediaUrl, player.videoRef]);

  const cssRect = useMemo(
    () => containRect(stageSize.width, stageSize.height, videoSize.width, videoSize.height),
    [stageSize, videoSize],
  );

  const visible = doc ? visibleCueAt(cues, player.timeMs) : null;
  const layout = visible ? layouts[visible.id] : undefined;

  return (
    <div className="stage-shell">
      <div
        className="stage"
        ref={stageRef}
        data-testid="stage"
        style={{ aspectRatio: `${frame.width} / ${frame.height}` }}
      >
        <video
          ref={player.videoRef}
          className="stage-video"
          src={mediaUrl ?? undefined}
          playsInline
          preload="metadata"
          data-testid="video-element"
        />
        <SubtitleCanvas frame={frame} settings={settings} layout={layout} visible={visible} cssRect={cssRect} />

        {player.seeking && (
          <div className="seeking-badge" data-testid="seeking-badge" role="status">
            <span className="spinner" /> 定位中…
          </div>
        )}

        {!mediaUrl && (
          <div className="stage-empty" data-testid="stage-empty">
            <div className="stage-empty-icon">🎬</div>
            <p>尚未载入视频</p>
            <p className="muted">从右上角「导入本地视频」，或「生成 5 秒测试画面」开始</p>
          </div>
        )}

        {mediaUrl && !player.hasMedia && (
          <div className="stage-loading">媒体加载中…</div>
        )}
      </div>
    </div>
  );
}
