import { formatMs } from '../core/time';
import type { PlayerController } from '../hooks/usePlayer';

interface TransportProps {
  player: PlayerController;
  durationMs: number;
}

/** 自定义传输条：播放/暂停 + 实际时间读数（不提供墙钟推算）。 */
export function Transport({ player, durationMs }: TransportProps) {
  const total = durationMs || player.durationMs;
  return (
    <div className="transport" data-testid="transport">
      <button
        type="button"
        className="btn btn-primary btn-play"
        onClick={() => void player.togglePlay()}
        disabled={!player.hasMedia}
        data-testid="btn-play"
        aria-label={player.playing ? '暂停' : '播放'}
        title={player.playing ? '暂停（空格）' : '播放（空格）'}
      >
        {player.playing ? '⏸ 暂停' : '▶ 播放'}
      </button>
      <div className="time-readout" data-testid="time-readout">
        <span className="time-current">{formatMs(player.timeMs)}</span>
        <span className="time-sep">/</span>
        <span className="time-total">{formatMs(total)}</span>
      </div>
      <div className="transport-hint">
        {player.seeking ? (
          <span className="seeking-text" data-testid="seeking-text">定位中…</span>
        ) : (
          <span>空格播放/暂停 · 点击时间轴拖动或跳转</span>
        )}
      </div>
    </div>
  );
}
