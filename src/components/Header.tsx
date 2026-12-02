import { useRef } from 'react';

interface HeaderProps {
  projectName: string;
  revision: number;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  canUndo: boolean;
  canRedo: boolean;
  busy: boolean;
  exporting: boolean;
  onImportFile: (file: File) => void;
  onGenerate: () => void;
  onLoadSample: () => void;
  onLoadSyncSample: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onExport: () => void;
  onNewProject: () => void;
}

export function Header(props: HeaderProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  return (
    <header className="app-header" data-testid="app-header">
      <div className="brand">
        <span className="brand-mark">字</span>
        <div className="brand-text">
          <strong>字幕工作台</strong>
          <span className="brand-sub">Subtitle Workbench · 单轨 · 整数毫秒</span>
        </div>
      </div>

      <div className="project-meta" data-testid="project-meta">
        <span className="project-name" title={props.projectName}>{props.projectName}</span>
        <span className="revision-tag" data-testid="revision-tag">修订 #{props.revision}</span>
        <span className={`save-state save-${props.saveState}`} data-testid="save-state">
          {props.saveState === 'saving' ? '保存中…' : props.saveState === 'saved' ? '已自动保存到 IndexedDB' : props.saveState === 'error' ? '保存失败' : ''}
        </span>
      </div>

      <div className="header-actions">
        <input
          ref={fileRef}
          type="file"
          accept="video/*"
          className="hidden-file"
          data-testid="header-file-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) props.onImportFile(f);
            e.target.value = '';
          }}
        />
        <button type="button" className="btn btn-ghost" data-testid="btn-import" onClick={() => fileRef.current?.click()} disabled={props.busy}>
          📁 导入视频
        </button>
        <button type="button" className="btn btn-ghost" data-testid="btn-generate" onClick={props.onGenerate} disabled={props.busy}>
          🎞️ 生成测试画面
        </button>
        <button type="button" className="btn btn-ghost" data-testid="btn-sample" onClick={props.onLoadSample} disabled={props.busy}>
          🧪 规范示例
        </button>
        <button type="button" className="btn btn-ghost" data-testid="btn-sync-sample" onClick={props.onLoadSyncSample} disabled={props.busy}>
          🧭 同步示例
        </button>
        <span className="header-divider" />
        <button type="button" className="btn btn-icon" data-testid="btn-undo" onClick={props.onUndo} disabled={!props.canUndo} title="撤销 Ctrl+Z">
          ↶ 撤销
        </button>
        <button type="button" className="btn btn-icon" data-testid="btn-redo" onClick={props.onRedo} disabled={!props.canRedo} title="重做 Ctrl+Shift+Z">
          ↷ 重做
        </button>
        <button type="button" className="btn btn-icon" data-testid="btn-save" onClick={props.onSave} title="立即保存到 IndexedDB Ctrl+S">
          💾 保存
        </button>
        <button type="button" className="btn btn-primary" data-testid="btn-export" onClick={props.onExport} disabled={props.exporting}>
          {props.exporting ? '导出中…' : '⬇ 导出 JSON 字幕包'}
        </button>
        <button type="button" className="btn btn-icon" data-testid="btn-new" onClick={props.onNewProject} title="新建空白工程">
          ＋ 新建
        </button>
      </div>
    </header>
  );
}
