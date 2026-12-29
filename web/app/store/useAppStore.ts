import { useCallback } from 'react';
import { create } from 'zustand';
import { getInitialLang, translate, type DictKey, type Lang } from '../lib/i18n.ts';
import { applyTheme, getInitialTheme, type Theme } from '../lib/theme.ts';

export type SseStatus = 'idle' | 'connected' | 'reconnecting' | 'offline';

export interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'ok' | 'warn' | 'error';
}

interface AppStore {
  theme: Theme;
  lang: Lang;
  sseStatus: SseStatus;
  toasts: ToastItem[];
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  setLang: (lang: Lang) => void;
  toggleLang: () => void;
  setSseStatus: (status: SseStatus) => void;
  pushToast: (message: string, tone?: ToastItem['tone']) => void;
  dismissToast: (id: number) => void;
}

let toastSeq = 0;

export const useAppStore = create<AppStore>((set, get) => ({
  theme: getInitialTheme(),
  lang: getInitialLang(),
  sseStatus: 'idle',
  toasts: [],
  setTheme: (theme) => {
    applyTheme(theme);
    set({ theme });
  },
  toggleTheme: () => {
    const next: Theme = get().theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    set({ theme: next });
  },
  setLang: (lang) => {
    try {
      localStorage.setItem('boss-web-lang', lang);
    } catch {
      // ignore
    }
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    set({ lang });
  },
  toggleLang: () => {
    const next: Lang = get().lang === 'zh' ? 'en' : 'zh';
    get().setLang(next);
  },
  setSseStatus: (sseStatus) => set({ sseStatus }),
  pushToast: (message, tone = 'info') => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, message, tone }] }));
    window.setTimeout(() => get().dismissToast(id), 3600);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export function useT(): (key: DictKey) => string {
  const lang = useAppStore((s) => s.lang);
  return useCallback((key: DictKey) => translate(lang, key), [lang]);
}
