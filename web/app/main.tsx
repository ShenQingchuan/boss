import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { applyTheme, getInitialTheme } from './lib/theme.ts';
import { getInitialLang } from './lib/i18n.ts';
import './index.css';

applyTheme(getInitialTheme());
document.documentElement.lang = getInitialLang() === 'zh' ? 'zh-CN' : 'en';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
