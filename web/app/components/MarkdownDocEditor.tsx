/**
 * Unified Notion-style live WYSIWYG Markdown editor backed by Studio's `docs` engine.
 *
 * Key UX properties:
 *  - Maintains an LRU Keep-Alive pool (up to 10 live Studio `docs` iframes) so switching
 *    between Specs / Engineering docs or toggling Doc <-> Markdown NEVER destroys or
 *    reloads previously opened instances (0ms instant switch, preserves cursor & scroll).
 *  - Calm, tagless save indicator + integrated left/right sidebar collapse triggers.
 *  - Full-bleed, borderless Markdown source editor (`spellCheck={false}`, Tab indent, Cmd/Ctrl+S).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { IconButton } from '@astryxdesign/core/IconButton';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import type { MarkdownDocOpenResponse } from '../../shared/types.ts';
import { translate } from '../lib/i18n.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import {
  createStudioBridge,
  type ExportFormatItem,
  type SavedState,
} from './StudioBridge.ts';
import { SavedStatusText } from './UiPrimitives.tsx';
import { MarkdownCodeEditor } from './MarkdownCodeEditor.tsx';
import {
  DownloadIcon,
  FileCodeIcon,
  FileTextIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  RotateCwIcon,
  SaveIcon,
} from './Icons.tsx';

type EditorMode = 'live' | 'source';
const MAX_POOLED_FRAMES = 10;

interface PooledFrame {
  docKey: string;
  url: string;
  targetOrigin: string;
  title: string;
  lang: 'zh' | 'en';
  ready: boolean;
  savedState: SavedState | null;
  formats: ExportFormatItem[];
  lastUsedAt: number;
}

function studioLangTag(lang: 'zh' | 'en'): string {
  return lang === 'zh' ? 'zh-Hans' : 'en';
}

function buildIframeUrl(res: MarkdownDocOpenResponse, lang: 'zh' | 'en'): string {
  if (res.serverKind === 'static-fallback') return res.url;
  try {
    const u = new URL(res.url, location.origin);
    u.searchParams.set('open_artifacts_shell', location.origin);
    if (!u.searchParams.has('open_artifacts_id')) {
      u.searchParams.set('open_artifacts_id', res.studioId);
    }
    u.searchParams.set('lang', studioLangTag(lang));
    return u.toString();
  } catch {
    return res.url;
  }
}

function withLangParam(rawUrl: string, lang: 'zh' | 'en'): string {
  try {
    const u = new URL(rawUrl, location.origin);
    u.searchParams.set('lang', studioLangTag(lang));
    return u.toString();
  } catch {
    return rawUrl;
  }
}

export function MarkdownDocEditor({
  docKey,
  markdown,
  openLiveDoc,
  onSaveSource,
  onReloadSource,
}: {
  /** Unique key per file (e.g. `spec:wid:checkout:README.md` or `eng:wid:auth:adr/001.md`) */
  docKey: string;
  markdown: string;
  openLiveDoc: (lang: string) => Promise<MarkdownDocOpenResponse>;
  onSaveSource: (nextMarkdown: string) => Promise<void>;
  onReloadSource?: () => Promise<string | void>;
}) {
  const t = useT();
  const theme = useAppStore((s) => s.theme);
  const lang = useAppStore((s) => s.lang);
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const rightRailOpen = useAppStore((s) => s.rightRailOpen);
  const toggleLeftSidebar = useAppStore((s) => s.toggleLeftSidebar);
  const toggleRightRail = useAppStore((s) => s.toggleRightRail);
  const pushToast = useAppStore((s) => s.pushToast);

  const [mode, setMode] = useState<EditorMode>('live');
  const [pool, setPool] = useState<PooledFrame[]>([]);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [errorByKey, setErrorByKey] = useState<Record<string, string>>({});

  // Source mode state
  const [sourceDraft, setSourceDraft] = useState(markdown);
  const [savingSource, setSavingSource] = useState(false);

  const iframeRefs = useRef<Map<string, HTMLIFrameElement | null>>(new Map());
  const bridgesRef = useRef<Map<string, ReturnType<typeof createStudioBridge>>>(new Map());
  const readyTimersRef = useRef<Map<string, number>>(new Map());
  const poolRef = useRef<PooledFrame[]>(pool);
  poolRef.current = pool;
  const openLiveDocRef = useRef(openLiveDoc);
  openLiveDocRef.current = openLiveDoc;

  const activeFrame = pool.find((f) => f.docKey === docKey) ?? null;
  const activeError = errorByKey[docKey] ?? null;

  useEffect(() => {
    setSourceDraft(markdown);
  }, [docKey]);

  useEffect(() => {
    if (mode !== 'source') {
      setSourceDraft(markdown);
    }
  }, [markdown, mode]);

  const clearReadyTimer = useCallback((key: string) => {
    const timer = readyTimersRef.current.get(key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      readyTimersRef.current.delete(key);
    }
  }, []);

  const ensureBridge = useCallback(
    (frameKey: string, targetOrigin: string) => {
      const existing = bridgesRef.current.get(frameKey);
      if (existing) return existing;
      const bridge = createStudioBridge(
        () => iframeRefs.current.get(frameKey) ?? null,
        () => targetOrigin,
        () => useAppStore.getState().theme,
        () => useAppStore.getState().lang,
        {
          onReady: () => {
            clearReadyTimer(frameKey);
            setPool((prev) =>
              prev.map((f) => (f.docKey === frameKey && !f.ready ? { ...f, ready: true } : f)),
            );
          },
          onSaved: (state) => {
            setPool((prev) =>
              prev.map((f) => (f.docKey === frameKey ? { ...f, savedState: state } : f)),
            );
          },
          onFormats: (items) => {
            setPool((prev) =>
              prev.map((f) => (f.docKey === frameKey ? { ...f, formats: items } : f)),
            );
          },
          onExportState: (_req, state, reason) => {
            if (state === 'failed' || state === 'unsupported' || state === 'busy') {
              pushToast(reason || `Export ${state}`, 'warn');
            }
          },
        },
      );
      const detach = bridge.attach();
      const wrapped = { ...bridge, detach };
      bridgesRef.current.set(frameKey, wrapped as ReturnType<typeof createStudioBridge> & { detach?: () => void });
      return wrapped;
    },
    [clearReadyTimer, pushToast],
  );

  // Clean up all bridges and timers on unmount
  useEffect(() => {
    return () => {
      for (const timer of readyTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      readyTimersRef.current.clear();
      for (const b of bridgesRef.current.values()) {
        (b as { detach?: () => void }).detach?.();
      }
      bridgesRef.current.clear();
    };
  }, []);

  const openIntoPool = useCallback(
    async (targetKey: string, forceReload = false) => {
      const existing = poolRef.current.find((f) => f.docKey === targetKey);
      if (existing && !forceReload) {
        // Touch LRU timestamp without reloading iframe
        setPool((prev) =>
          prev.map((f) => (f.docKey === targetKey ? { ...f, lastUsedAt: Date.now() } : f)),
        );
        return;
      }

      setLoadingKey(targetKey);
      setErrorByKey((prev) => {
        if (!(targetKey in prev)) return prev;
        const next = { ...prev };
        delete next[targetKey];
        return next;
      });

      try {
        const currentLang = useAppStore.getState().lang;
        const res = await openLiveDocRef.current(studioLangTag(currentLang));
        if (res.serverKind === 'static-fallback') {
          throw new Error(translate(currentLang, 'editorOffline'));
        }
        const iframeUrl = buildIframeUrl(res, currentLang);
        let targetOrigin = location.origin;
        try {
          targetOrigin = new URL(iframeUrl, location.origin).origin;
        } catch {
          targetOrigin = location.origin;
        }
        ensureBridge(targetKey, targetOrigin);

        setPool((prev) => {
          const filtered = prev.filter((f) => f.docKey !== targetKey);
          const nextEntry: PooledFrame = {
            docKey: targetKey,
            url: iframeUrl,
            targetOrigin,
            title: res.title,
            lang: currentLang,
            ready: false,
            savedState: null,
            formats: [],
            lastUsedAt: Date.now(),
          };
          const combined = [...filtered, nextEntry];
          if (combined.length > MAX_POOLED_FRAMES) {
            // Evict least-recently-used non-active frame
            const sorted = [...combined].sort((a, b) => a.lastUsedAt - b.lastUsedAt);
            const victim = sorted.find((f) => f.docKey !== targetKey);
            if (victim) {
              clearReadyTimer(victim.docKey);
              const oldBridge = bridgesRef.current.get(victim.docKey) as
                | { detach?: () => void }
                | undefined;
              oldBridge?.detach?.();
              bridgesRef.current.delete(victim.docKey);
              iframeRefs.current.delete(victim.docKey);
              return combined.filter((f) => f.docKey !== victim.docKey);
            }
          }
          return combined;
        });
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : translate(useAppStore.getState().lang, 'editorOffline');
        setErrorByKey((prev) => ({ ...prev, [targetKey]: msg }));
      } finally {
        setLoadingKey((cur) => (cur === targetKey ? null : cur));
      }
    },
    [clearReadyTimer, ensureBridge],
  );

  // Open current doc into pool (no-op if already warm in pool!)
  useEffect(() => {
    if (mode === 'live') {
      void openIntoPool(docKey, false);
    }
  }, [docKey, mode, openIntoPool]);

  // Broadcast theme change to ALL mounted pooled iframes simultaneously
  useEffect(() => {
    for (const bridge of bridgesRef.current.values()) {
      bridge.syncTheme();
    }
  }, [theme]);

  // Update active frame URL language when UI language toggles
  useEffect(() => {
    setPool((prev) => {
      let changed = false;
      const next = prev.map((f) => {
        if (f.lang === lang) return f;
        changed = true;
        return { ...f, lang, ready: false, url: withLangParam(f.url, lang) };
      });
      return changed ? next : prev;
    });
  }, [lang]);

  const handleModeChange = async (next: string) => {
    const nextMode: EditorMode = next === 'source' ? 'source' : 'live';
    if (nextMode === mode) return;
    if (nextMode === 'source' && onReloadSource) {
      try {
        const fresh = await onReloadSource();
        if (typeof fresh === 'string') setSourceDraft(fresh);
      } catch {
        /* keep current markdown */
      }
    }
    setMode(nextMode);
  };

  const handleSaveSource = async () => {
    if (savingSource) return;
    setSavingSource(true);
    try {
      await onSaveSource(sourceDraft);
      pushToast(t('saved'), 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setSavingSource(false);
    }
  };

  const handleReload = () => {
    const iframe = iframeRefs.current.get(docKey);
    if (!iframe || !activeFrame) {
      void openIntoPool(docKey, true);
      return;
    }
    setPool((prev) => prev.map((f) => (f.docKey === docKey ? { ...f, ready: false } : f)));
    iframe.src = activeFrame.url;
  };

  const sourceDirty = sourceDraft !== markdown;
  const activeBridge = bridgesRef.current.get(docKey);
  const exportItems = (activeFrame?.formats ?? []).map((f) => ({
    label: f.label || f.format.toUpperCase(),
    isDisabled: f.disabled,
    onClick: () => activeBridge?.requestExport(f.format, f.variants?.[0]?.id),
  }));

  const isLoadingActive = loadingKey === docKey && !activeFrame;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Slim toolbar: left collapse | mode switch + quiet save status | export + reload + right collapse */}
      <div className="h-10 shrink-0 px-3 border-b border-[var(--color-border)] bg-[var(--color-background-surface)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <IconButton
            variant="ghost"
            size="sm"
            label={leftSidebarOpen ? t('hideLeftSidebar') : t('showLeftSidebar')}
            tooltip={leftSidebarOpen ? t('hideLeftSidebar') : t('showLeftSidebar')}
            icon={leftSidebarOpen ? <PanelLeftCloseIcon size={15} /> : <PanelLeftOpenIcon size={15} />}
            onClick={toggleLeftSidebar}
          />

          <SegmentedControl
            size="sm"
            label={t('editorMode')}
            value={mode}
            onChange={(next) => void handleModeChange(next)}
          >
            <SegmentedControlItem
              value="live"
              label={t('editorModeRich')}
              icon={<FileTextIcon size={13} />}
            />
            <SegmentedControlItem
              value="source"
              label={t('editorModeSource')}
              icon={<FileCodeIcon size={13} />}
            />
          </SegmentedControl>

          {mode === 'live' && activeFrame?.savedState ? (
            <SavedStatusText state={activeFrame.savedState} />
          ) : null}

          {mode === 'source' && sourceDirty ? (
            <SavedStatusText state="unsaved" />
          ) : null}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {mode === 'live' ? (
            <>
              {exportItems.length > 0 ? (
                <DropdownMenu
                  button={{
                    variant: 'ghost',
                    size: 'sm',
                    label: t('export'),
                    icon: <DownloadIcon size={14} />,
                  }}
                  items={exportItems}
                />
              ) : null}
              <IconButton
                variant="ghost"
                size="sm"
                label={t('reloadEditor')}
                tooltip={t('reloadEditor')}
                icon={<RotateCwIcon size={14} />}
                onClick={handleReload}
              />
            </>
          ) : (
            <Button
              variant="primary"
              size="sm"
              label={savingSource ? t('saving') : t('saveSource')}
              icon={<SaveIcon size={13} />}
              isLoading={savingSource}
              isDisabled={!sourceDirty && !savingSource}
              onClick={() => void handleSaveSource()}
            />
          )}

          <IconButton
            variant="ghost"
            size="sm"
            label={rightRailOpen ? t('hideRightRail') : t('showRightRail')}
            tooltip={rightRailOpen ? t('hideRightRail') : t('showRightRail')}
            icon={rightRailOpen ? <PanelRightCloseIcon size={15} /> : <PanelRightOpenIcon size={15} />}
            onClick={toggleRightRail}
          />
        </div>
      </div>

      {/* Main surface: Keep-Alive iframe pool stays mounted even while in Markdown source mode */}
      <div className="flex-1 relative min-h-0 overflow-hidden bg-[var(--color-background-surface)]">
        {/* Pooled live Studio Docs iframes */}
        <div
          className={`absolute inset-0 ${mode === 'live' ? 'visible opacity-100' : 'invisible opacity-0 pointer-events-none'}`}
        >
          {pool.map((frame) => {
            const isCurrent = frame.docKey === docKey;
            return (
              <div
                key={frame.docKey}
                className={`absolute inset-0 transition-opacity duration-150 ${
                  isCurrent
                    ? 'opacity-100 z-10 visible'
                    : 'opacity-0 z-0 invisible pointer-events-none'
                }`}
              >
                {isCurrent && !frame.ready ? (
                  <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--color-background-body)]/85 backdrop-blur-xs gap-2.5 pointer-events-none">
                    <Spinner size="sm" aria-label={t('loadingEditor')} />
                    <Text type="supporting" size="sm" color="secondary">
                      {t('loadingEditor')}
                    </Text>
                  </div>
                ) : null}
                <iframe
                  ref={(el) => {
                    iframeRefs.current.set(frame.docKey, el);
                  }}
                  src={frame.url}
                  title={frame.title}
                  onLoad={() => {
                    bridgesRef.current.get(frame.docKey)?.handleLoad();
                    clearReadyTimer(frame.docKey);
                    const timer = window.setTimeout(() => {
                      readyTimersRef.current.delete(frame.docKey);
                      setPool((prev) =>
                        prev.map((f) => (f.docKey === frame.docKey ? { ...f, ready: true } : f)),
                      );
                    }, 450);
                    readyTimersRef.current.set(frame.docKey, timer);
                  }}
                  className="w-full h-full border-0 block bg-[var(--color-background-surface)]"
                  allow="clipboard-read; clipboard-write"
                />
              </div>
            );
          })}

          {isLoadingActive ? (
            <div className="absolute inset-0 z-20 flex items-center justify-center gap-2.5 bg-[var(--color-background-body)]">
              <Spinner size="sm" aria-label={t('loadingEditor')} />
              <Text type="supporting" size="sm" color="secondary">
                {t('loadingEditor')}
              </Text>
            </div>
          ) : null}

          {!isLoadingActive && activeError && !activeFrame ? (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-6 text-center gap-3 bg-[var(--color-background-body)]">
              <Text size="sm" color="secondary">
                {activeError}
              </Text>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  label={t('retry')}
                  onClick={() => void openIntoPool(docKey, true)}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  label={t('editorModeSource')}
                  onClick={() => setMode('source')}
                />
              </div>
            </div>
          ) : null}
        </div>

        {/* Full-bleed Astryx syntax-highlighted Markdown code editor */}
        {mode === 'source' ? (
          <div className="absolute inset-0 z-20 flex flex-col">
            <MarkdownCodeEditor
              ariaLabel={t('editorModeSource')}
              value={sourceDraft}
              onChange={setSourceDraft}
              disabled={savingSource}
              onSave={() => {
                if (sourceDirty) void handleSaveSource();
              }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
