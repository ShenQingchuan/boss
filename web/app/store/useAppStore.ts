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
  leftSidebarOpen: boolean;
  rightRailOpen: boolean;
  toasts: ToastItem[];
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  setLang: (lang: Lang) => void;
  toggleLang: () => void;
  toggleLeftSidebar: () => void;
  toggleRightRail: () => void;
  setSseStatus: (status: SseStatus) => void;
  pushToast: (message: string, tone?: ToastItem['tone']) => void;
  dismissToast: (id: number) => void;
}

function readBoolStorage(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === '0') return false;
    if (raw === '1') return true;
  } catch {
    // ignore
  }
  return fallback;
}

function writeBoolStorage(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // ignore
  }
}

let toastSeq = 0;

export const useAppStore = create<AppStore>((set, get) => ({
  theme: getInitialTheme(),
  lang: getInitialLang(),
  sseStatus: 'idle',
  leftSidebarOpen: readBoolStorage('boss-web-left-sidebar', true),
  rightRailOpen: readBoolStorage('boss-web-right-rail', true),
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
  toggleLeftSidebar: () => {
    const next = !get().leftSidebarOpen;
    writeBoolStorage('boss-web-left-sidebar', next);
    set({ leftSidebarOpen: next });
  },
  toggleRightRail: () => {
    const next = !get().rightRailOpen;
    writeBoolStorage('boss-web-right-rail', next);
    set({ rightRailOpen: next });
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
