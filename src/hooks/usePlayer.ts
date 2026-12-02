import { useCallback, useEffect, useRef, useState } from 'react';
import { floorCurrentTimeMs } from '../core/time';

/**
 * 播放器控制：
 *  - 时间只从 video.currentTime 实时读取并 floor(*1000)；
 *  - seek 发起后置「定位中」，由媒体的 seeking/seeked 事件驱动清除，
 *    绝不用墙钟延迟推算新媒体位置；
 *  - rAF 持续同步实际 currentTime，保证暂停中拖时间、快速跳句后高亮无残留。
 */
export function usePlayer() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [timeMs, setTimeMs] = useState(0);
  const timeRef = useRef(0);
  const [durationMs, setDurationMs] = useState(0);
  const durationRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [seeking, setSeeking] = useState(false);
  const [hasMedia, setHasMedia] = useState(false);
  const latestTargetRef = useRef<number | null>(null);

  const syncTime = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const t = floorCurrentTimeMs(v.currentTime);
    timeRef.current = t;
    setTimeMs(t);
  }, []);

  // 每帧读取真实 currentTime（播放/暂停都运行）
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      syncTime();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [syncTime]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    const onLoadedMetadata = () => {
      const d = Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 1000) : 0;
      durationRef.current = d;
      setDurationMs(d);
      setHasMedia(true);
      syncTime();
    };
    const onSeeking = () => setSeeking(true);
    const onSeeked = () => {
      syncTime();
      const actual = timeRef.current;
      const target = latestTargetRef.current;
      // 快速连续 seek 时，旧 seek 的 seeked 可能先到：实际位置未达最新目标则保持定位中
      if (target == null || Math.abs(actual - target) <= 2) {
        latestTargetRef.current = null;
        setSeeking(false);
      }
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onEnded = () => setPlaying(false);
    const onEmptied = () => {
      setHasMedia(false);
      setDurationMs(0);
      durationRef.current = 0;
    };

    v.addEventListener('loadedmetadata', onLoadedMetadata);
    v.addEventListener('durationchange', onLoadedMetadata);
    v.addEventListener('seeking', onSeeking);
    v.addEventListener('seeked', onSeeked);
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('ended', onEnded);
    v.addEventListener('emptied', onEmptied);
    return () => {
      v.removeEventListener('loadedmetadata', onLoadedMetadata);
      v.removeEventListener('durationchange', onLoadedMetadata);
      v.removeEventListener('seeking', onSeeking);
      v.removeEventListener('seeked', onSeeked);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('ended', onEnded);
      v.removeEventListener('emptied', onEmptied);
    };
  }, [syncTime]);

  /** 跳转到整数毫秒（实际赋值 currentTime 秒）。 */
  const seekTo = useCallback(
    (ms: number) => {
      const v = videoRef.current;
      if (!v) return;
      const target = Math.max(0, Math.round(ms));
      // 媒体尚无 source / 元数据：不发起 seek、不置定位态（新 src 载入后自然从 0 开始）
      if (!v.currentSrc && !v.src) {
        timeRef.current = 0;
        setTimeMs(0);
        return;
      }
      // 已在同一毫秒桶内：无需发起 seek，避免定位标记卡死
      if (Math.abs(timeRef.current - target) === 0 && v.readyState >= 1) {
        syncTime();
        return;
      }
      latestTargetRef.current = target;
      setSeeking(true);
      try {
        v.currentTime = target / 1000;
      } catch {
        setSeeking(false);
      }
      // 只读取媒体元素当前实际值（可能仍是旧值，下一帧 rAF 会纠正）
      syncTime();
    },
    [syncTime],
  );

  const togglePlay = useCallback(async () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      try {
        await v.play();
      } catch {
        /* 自动播放被拦截等：由 UI 提示 */
      }
    } else {
      v.pause();
    }
  }, []);

  return {
    videoRef,
    timeMs,
    timeRef,
    durationMs,
    durationRef,
    playing,
    seeking,
    hasMedia,
    seekTo,
    togglePlay,
  };
}

export type PlayerController = ReturnType<typeof usePlayer>;
