import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// 内置思源黑体（含中文子集 woff2），保证字体晚就绪/离线环境下 Canvas 仍有真实 CJK 字体
import '@fontsource/noto-sans-sc/400.css';
import '@fontsource/noto-sans-sc/700.css';
import './styles.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
