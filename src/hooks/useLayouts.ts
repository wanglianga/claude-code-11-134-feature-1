import { useEffect, useMemo, useState } from 'react';
import type { ProjectDoc } from '../core/types';
import { getFontOption } from '../core/types';
import { computeLayouts } from '../lib/layouts';

/**
 * 字体就绪状态 + 实时布局。
 * 触发所选字体（含内置 @fontsource 字体）加载，等 document.fonts.ready；
 * 字体晚就绪时先以回退字体测量并标记 fontReady=false，就绪后自动重新实测。
 */
export function useLayouts(doc: ProjectDoc | null) {
  const [fontReady, setFontReady] = useState(false);
  const settings = doc?.settings;

  useEffect(() => {
    if (!settings) return;
    let alive = true;
    let settled = false;
    setFontReady(false);
    const option = getFontOption(settings.fontFamilyId);
    const sample = '字幕工作台 组合字符 é 世界 ABC123 😀';
    const markReady = () => {
      if (alive && !settled) {
        settled = true;
        setFontReady(true);
      }
    };
    try {
      const loadPromise = document.fonts.load(`700 ${settings.fontSize}px ${option.primaryFamily}`, sample);
      Promise.allSettled([loadPromise, document.fonts.ready]).then(markReady);
    } catch {
      document.fonts?.ready.then(markReady).catch(markReady);
    }
    document.fonts?.addEventListener?.('loadingdone', markReady);
    // 兜底：字体加载异常慢时，2.5s 后按当前可用字体继续（不阻塞编辑）
    const timer = window.setTimeout(markReady, 2500);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.fonts?.removeEventListener?.('loadingdone', markReady);
    };
  }, [settings]);

  const layouts = useMemo(() => {
    if (!doc) return {};
    return computeLayouts(doc, fontReady);
  }, [doc, fontReady]);

  return { layouts, fontReady };
}
