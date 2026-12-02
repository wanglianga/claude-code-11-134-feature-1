/** 轻量唯一 id（不依赖 React）。 */
export function uid(prefix = 'cue'): string {
  const g = globalThis.crypto;
  if (g && typeof g.randomUUID === 'function') {
    return `${prefix}_${g.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e9).toString(36)}`;
}
