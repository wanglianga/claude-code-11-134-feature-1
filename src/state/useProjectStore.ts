import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectDoc } from '../core/types';
import { bumpRevision } from '../core/cues';
import { clearProjectDoc, saveProjectDoc } from '../storage/idb';

export interface ToastItem {
  id: number;
  kind: 'info' | 'success' | 'error';
  message: string;
}

interface CommitOptions {
  /** 连续编辑合并到同一条撤销记录（如打字、拖动滑块）；传入合并键 */
  coalesceKey?: string;
}

const HISTORY_LIMIT = 120;

/**
 * 工程文档状态 + 撤销/重做 + IndexedDB 自动恢复。
 * 每次原子提交产生新的修订号；连续文本/滑块编辑通过 coalesceKey 合并为一步撤销。
 */
export function useProjectStore() {
  const [doc, setDoc] = useState<ProjectDoc | null>(null);
  const docRef = useRef<ProjectDoc | null>(null);
  const pastRef = useRef<ProjectDoc[]>([]);
  const futureRef = useRef<ProjectDoc[]>([]);
  // 仅用 setter 在 ref 栈变化后触发重渲染（canUndo/canRedo 直接读 ref）
  const [, setHistoryVersion] = useState(0);
  const coalesceKeyRef = useRef<string | null>(null);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastId = useRef(1);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const saveTimer = useRef<number | null>(null);

  const dismissToast = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (message: string, kind: ToastItem['kind'] = 'info') => {
      const id = toastId.current++;
      setToasts((list) => [...list.slice(-4), { id, kind, message }]);
      window.setTimeout(() => dismissToast(id), kind === 'error' ? 6000 : 3600);
    },
    [dismissToast],
  );

  const applyDoc = useCallback((next: ProjectDoc, opts?: CommitOptions) => {
    const prev = docRef.current;
    if (!prev) {
      docRef.current = next;
      setDoc(next);
      return;
    }
    const key = opts?.coalesceKey ?? null;
    if (key && coalesceKeyRef.current === key) {
      // 同一次连续编辑：不新增撤销快照
    } else {
      pastRef.current.push(prev);
      if (pastRef.current.length > HISTORY_LIMIT) pastRef.current.shift();
      futureRef.current = [];
      coalesceKeyRef.current = key;
      setHistoryVersion((v) => v + 1);
    }
    docRef.current = next;
    setDoc(next);
  }, []);

  /** 原子提交一个补丁（字幕/设置等），修订号 +1，进入撤销栈。 */
  const commitPatch = useCallback(
    (patch: Partial<ProjectDoc>, opts?: CommitOptions) => {
      const prev = docRef.current;
      if (!prev) return;
      const next = bumpRevision(prev, patch);
      applyDoc(next, opts);
    },
    [applyDoc],
  );

  /** 静默更新（如媒体时长元数据）：不产生修订、不进撤销栈。 */
  const mutateSilent = useCallback((patch: Partial<ProjectDoc>) => {
    const prev = docRef.current;
    if (!prev) return;
    const next: ProjectDoc = { ...prev, ...patch, updatedAt: Date.now() };
    docRef.current = next;
    setDoc(next);
  }, []);

  /** 载入一份文档（启动恢复 / 示例工程），重置撤销栈。 */
  const loadDocument = useCallback((next: ProjectDoc) => {
    pastRef.current = [];
    futureRef.current = [];
    coalesceKeyRef.current = null;
    docRef.current = next;
    setDoc(next);
    setHistoryVersion((v) => v + 1);
  }, []);

  const endCoalesce = useCallback(() => {
    coalesceKeyRef.current = null;
  }, []);

  const undo = useCallback(() => {
    const prev = pastRef.current.pop();
    if (!prev) return;
    const cur = docRef.current;
    if (cur) futureRef.current.push(cur);
    coalesceKeyRef.current = null;
    docRef.current = prev;
    setDoc(prev);
    setHistoryVersion((v) => v + 1);
  }, []);

  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) return;
    const cur = docRef.current;
    if (cur) pastRef.current.push(cur);
    coalesceKeyRef.current = null;
    docRef.current = next;
    setDoc(next);
    setHistoryVersion((v) => v + 1);
  }, []);

  const canUndo = pastRef.current.length > 0;
  const canRedo = futureRef.current.length > 0;

  /** 立即把当前文档写入 IndexedDB。 */
  const flushSave = useCallback(async () => {
    const current = docRef.current;
    if (!current) return;
    setSaveState('saving');
    try {
      await saveProjectDoc(current);
      setSaveState('saved');
    } catch (err) {
      setSaveState('error');
      toast(`工程自动保存失败：${(err as Error).message}`, 'error');
    }
  }, [toast]);

  // 文档变化后防抖自动保存到 IndexedDB（工程恢复）
  useEffect(() => {
    if (!doc) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    setSaveState('saving');
    saveTimer.current = window.setTimeout(() => {
      void flushSave();
    }, 500);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, [doc, flushSave]);

  const discardStoredProject = useCallback(async () => {
    try {
      await clearProjectDoc();
    } catch {
      /* ignore */
    }
  }, []);

  return {
    doc,
    docRef,
    toast,
    toasts,
    dismissToast,
    saveState,
    commitPatch,
    mutateSilent,
    loadDocument,
    endCoalesce,
    undo,
    redo,
    canUndo,
    canRedo,
    flushSave,
    discardStoredProject,
  };
}

export type ProjectStore = ReturnType<typeof useProjectStore>;
