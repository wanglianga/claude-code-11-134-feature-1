/**
 * 代码生成的带时间标记测试画面：
 * 用 Canvas 逐帧绘制当前时间戳/秒区间刻度，经 canvas.captureStream +
 * MediaRecorder 录制成真实 WebM Blob，交给 HTMLMediaElement 播放。
 * 画面中烧录的时间与播放器 currentTime 同源同速率，便于人工/自动化核对。
 */
import type { TextMeasurer } from './layout';

export const PATTERN_WIDTH = 1280;
export const PATTERN_HEIGHT = 720;

const SECOND_COLORS = ['#1f3b57', '#3a2a57', '#1f5746', '#57401f', '#571f2e'];

/** 在给定 canvas 上下文上绘制 tMs 时刻的测试画面（纯绘制，便于测试）。 */
export function drawPatternFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  tMs: number,
  durationMs: number,
): void {
  const t = Math.max(0, Math.min(tMs, durationMs));
  const second = Math.min(Math.floor(t / 1000), Math.floor(durationMs / 1000));
  const color = SECOND_COLORS[second % SECOND_COLORS.length];

  // 背景按秒换色
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);

  // 顶部标题条
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(0, 0, width, 92);
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 34px "Noto Sans SC", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('代码生成 · 时间标记测试画面', 36, 46);
  ctx.textAlign = 'right';
  ctx.font = '600 30px ui-monospace, Consolas, monospace';
  ctx.fillText(`时长 ${durationMs} ms`, width - 36, 46);

  // 中央大时间戳
  const secPart = Math.floor(t / 1000);
  const msPart = Math.floor(t % 1000);
  const stamp = `${String(secPart).padStart(2, '0')}.${String(msPart).padStart(3, '0')}s`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 150px ui-monospace, "DejaVu Sans Mono", Consolas, monospace';
  ctx.fillText(stamp, width / 2, height / 2 - 40);

  // 当前秒区间标记
  ctx.font = '600 44px "Noto Sans SC", system-ui, sans-serif';
  ctx.fillStyle = '#ffd84d';
  ctx.fillText(`第 ${second + 1} 秒区间  [${second * 1000}, ${(second + 1) * 1000}) ms`, width / 2, height / 2 + 110);

  // 底部时间尺
  const rulerTop = height - 150;
  const rulerLeft = 60;
  const rulerRight = width - 60;
  const rulerW = rulerRight - rulerLeft;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(rulerLeft, rulerTop);
  ctx.lineTo(rulerRight, rulerTop);
  ctx.stroke();

  const tickEvery = 100; // 每 100ms 小刻度
  for (let ms = 0; ms <= durationMs; ms += tickEvery) {
    const x = rulerLeft + (ms / durationMs) * rulerW;
    const major = ms % 1000 === 0;
    const half = ms % 500 === 0;
    const len = major ? 46 : half ? 32 : 18;
    ctx.lineWidth = major ? 4 : 2;
    ctx.beginPath();
    ctx.moveTo(x, rulerTop);
    ctx.lineTo(x, rulerTop + len);
    ctx.stroke();
    if (major) {
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 26px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`${ms}`, x, rulerTop + len + 8);
      // 整秒分界竖线贯穿画面下部
      ctx.strokeStyle = 'rgba(255,216,77,0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, 110);
      ctx.lineTo(x, rulerTop);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    }
  }

  // 当前播放头
  const px = rulerLeft + (t / durationMs) * rulerW;
  ctx.fillStyle = '#ff5a5a';
  ctx.fillRect(px - 4, rulerTop - 26, 8, 92);
  ctx.beginPath();
  ctx.fillStyle = '#ff5a5a';
  ctx.moveTo(px, rulerTop - 34);
  ctx.lineTo(px - 14, rulerTop - 58);
  ctx.lineTo(px + 14, rulerTop - 58);
  ctx.closePath();
  ctx.fill();

  // 边框
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, width - 6, height - 6);
}

export interface GeneratedPattern {
  blob: Blob;
  url: string;
  durationMs: number;
  width: number;
  height: number;
  mime: string;
}

export interface GenerateOptions {
  durationMs?: number;
  fps?: number;
  width?: number;
  height?: number;
  onProgress?: (ratio: number) => void;
}

function pickMimeType(): string {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  if (typeof MediaRecorder === 'undefined') throw new Error('当前浏览器不支持 MediaRecorder，无法生成测试画面');
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

/**
 * 录制一段 durationMs 的标记画面。录制按真实时间进行（约 durationMs 毫秒），
 * 这样生成的媒体在 <video> 中以正常速率播放，烧录时间与 currentTime 对齐。
 */
export async function generatePatternVideo(options: GenerateOptions = {}): Promise<GeneratedPattern> {
  const durationMs = options.durationMs ?? 5000;
  const fps = options.fps ?? 30;
  const width = options.width ?? PATTERN_WIDTH;
  const height = options.height ?? PATTERN_HEIGHT;

  // 尽量等内置字体就绪，让画面中的中文标记使用真实字体
  try {
    await Promise.race([
      document.fonts?.ready ?? Promise.resolve(),
      new Promise((resolve) => setTimeout(resolve, 800)),
    ]);
  } catch {
    /* 字体等待失败不阻塞生成 */
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文');

  drawPatternFrame(ctx, width, height, 0, durationMs);

  const stream = canvas.captureStream(fps);
  const mimeType = pickMimeType();
  const recorder = new MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: 4_000_000,
  });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('MediaRecorder 录制失败'));
  });

  recorder.start(200);
  const startedAt = performance.now();

  await new Promise<void>((resolve) => {
    const renderTick = (): void => {
      const elapsed = performance.now() - startedAt;
      const t = Math.min(elapsed, durationMs);
      drawPatternFrame(ctx, width, height, t, durationMs);
      options.onProgress?.(Math.min(0.99, elapsed / durationMs));
      if (elapsed >= durationMs + 150) {
        try {
          recorder.stop();
        } catch {
          /* ignore */
        }
        resolve();
        return;
      }
      requestAnimationFrame(renderTick);
    };
    requestAnimationFrame(renderTick);
  });
  await stopped;

  const mime = recorder.mimeType || mimeType || 'video/webm';
  const blob = new Blob(chunks, { type: mime });
  const url = URL.createObjectURL(blob);
  options.onProgress?.(1);
  return { blob, url, durationMs, width, height, mime };
}

/** 基于共享 canvas 上下文的测量器（字体由调用方设置）。 */
export function createCanvasMeasurer(ctx: CanvasRenderingContext2D): TextMeasurer {
  return {
    measure(text: string): number {
      if (text.length === 0) return 0;
      return ctx.measureText(text).width;
    },
  };
}

/** 创建一个离屏测量 canvas 及其测量器。 */
export function createOffscreenMeasurer(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; measurer: TextMeasurer } {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建测量用 Canvas 2D 上下文');
  return { canvas, ctx, measurer: createCanvasMeasurer(ctx) };
}
