import { useRef } from 'react';
import type { ProjectDoc } from '../core/types';
import { formatMs } from '../core/time';

interface WelcomeOverlayProps {
  recoveryDoc: ProjectDoc | null;
  busy: boolean;
  busyLabel: string;
  onRecover: () => void;
  onDiscardRecovery: () => void;
  onImportFile: (file: File) => void;
  onGenerate: () => void;
  onLoadSample: () => void;
  onLoadSyncSample: () => void;
}

/** 首次进入 / 无工程时的工作台入口：恢复 IndexedDB 工程、导入视频、代码生成画面、规范示例。 */
export function WelcomeOverlay({
  recoveryDoc,
  busy,
  busyLabel,
  onRecover,
  onDiscardRecovery,
  onImportFile,
  onGenerate,
  onLoadSample,
  onLoadSyncSample,
}: WelcomeOverlayProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="welcome-overlay" data-testid="welcome-overlay">
      <div className="welcome-card">
        <div className="welcome-logo">字幕工作台</div>
        <p className="welcome-sub">React · TypeScript · Canvas · HTMLMediaElement · IndexedDB</p>
        <p className="welcome-desc">
          一边听看片段一边改字、拖动整数毫秒入出点；播放高亮、句表与 Canvas 画面严格绑定同一修订。
          时间以播放器 <code>floor(currentTime × 1000)</code> 为准，仅显示 <code>start ≤ t &lt; end</code> 的字幕。
        </p>

        {recoveryDoc && (
          <div className="recovery-card" data-testid="recovery-card">
            <h3>检测到上次未关闭的工程</h3>
            <p>
              「{recoveryDoc.name}」 · 修订 #{recoveryDoc.revision} · {recoveryDoc.cues.length} 条字幕 ·
              媒体 {recoveryDoc.media ? `${formatMs(recoveryDoc.media.durationMs)}（${recoveryDoc.media.name}）` : '无'}
            </p>
            <div className="welcome-actions">
              <button type="button" className="btn btn-primary" data-testid="btn-recover" onClick={onRecover} disabled={busy}>
                恢复工程
              </button>
              <button type="button" className="btn btn-ghost" data-testid="btn-discard-recovery" onClick={onDiscardRecovery} disabled={busy}>
                放弃并新建
              </button>
            </div>
          </div>
        )}

        <div className="welcome-grid">
          <button type="button" className="welcome-action" data-testid="welcome-import" onClick={() => fileRef.current?.click()} disabled={busy}>
            <span className="welcome-action-icon">📁</span>
            <strong>导入本地视频</strong>
            <span>选择 mp4/webm/mov 等浏览器可播放文件，视频 Blob 存入 IndexedDB</span>
          </button>
          <button type="button" className="welcome-action" data-testid="welcome-generate" onClick={onGenerate} disabled={busy}>
            <span className="welcome-action-icon">🎞️</span>
            <strong>代码生成测试画面</strong>
            <span>Canvas 绘制烧录时间戳与刻度，MediaRecorder 录制 5000ms WebM</span>
          </button>
          <button type="button" className="welcome-action highlight" data-testid="welcome-sample" onClick={onLoadSample} disabled={busy}>
            <span className="welcome-action-icon">🧪</span>
            <strong>载入规范示例 A/B</strong>
            <span>媒体 5000ms，A=[0,1000)、B=[2000,3000)，一键复现拖动冲突两路结果</span>
          </button>
          <button type="button" className="welcome-action" data-testid="welcome-sync-sample" onClick={onLoadSyncSample} disabled={busy}>
            <span className="welcome-action-icon">🧭</span>
            <strong>载入同步校准示例</strong>
            <span>源字幕来自另一剪辑版本，开头对齐后段漂移；4 个候选锚点分段线性修正</span>
          </button>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="video/*"
          className="hidden-file"
          data-testid="welcome-file-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportFile(f);
            e.target.value = '';
          }}
        />

        {busy && (
          <div className="welcome-busy" data-testid="welcome-busy">
            <span className="spinner" /> {busyLabel}
          </div>
        )}

        <p className="welcome-foot">纯本地浏览器应用，无账号、无服务器；工程自动保存在本浏览器 IndexedDB。</p>
      </div>
    </div>
  );
}
