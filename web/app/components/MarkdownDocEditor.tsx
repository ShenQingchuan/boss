/**
 * True single-instance Notion-style WYSIWYG Markdown editor backed by Studio's `docs` engine.
 *
 * Key UX properties:
 *  - Mounts ONE SINGLE `<iframe>` per workspace view and NEVER destroys or reloads it when
 *    switching between Doc A -> brand-new Doc B -> Doc C -> Engineering docs -> back to A.
 *  - On doc switch, the backend registers/updates the file's tab in the workspace shadow doc
 *    (~2ms) and returns the same base URL + `tabId`; the live iframe switches in-place via
 *    `goto_doc` postMessage (~15ms, zero reload, zero spinner).
 *  - Full-bleed Astryx syntax-highlighted Markdown code editor on mode switch.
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
  MessageSquareIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  RotateCcwIcon,
  RotateCwIcon,
  SaveIcon,
} from './Icons.tsx';

type EditorMode = 'live' | 'source';

interface MountedStudioInstance {
  /** Base Studio doc URL without hash/lang (identical across all docs in the same workspace) */
  baseUrl: string;
  /** Full iframe `src` used when initially mounting or reloading */
  iframeUrl: string;
  targetOrigin: string;
  lang: 'zh' | 'en';
  title: string;
}

function studioLangTag(lang: 'zh' | 'en'): string {
  return lang === 'zh' ? 'zh-Hans' : 'en';
}

function normalizeBaseUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl, location.origin);
    u.hash = '';
    u.search = '';
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function buildInitialIframeUrl(
  res: MarkdownDocOpenResponse,
  lang: 'zh' | 'en',
): { baseUrl: string; iframeUrl: string; targetOrigin: string } {
  const baseUrl = normalizeBaseUrl(res.url);
  if (res.serverKind === 'static-fallback') {
    return { baseUrl, iframeUrl: res.url, targetOrigin: location.origin };
  }
  try {
    const u = new URL(res.url, location.origin);
    u.searchParams.set('open_artifacts_shell', location.origin);
    if (!u.searchParams.has('open_artifacts_id')) {
      u.searchParams.set('open_artifacts_id', res.studioId);
    }
    u.searchParams.set('lang', studioLangTag(lang));
    u.searchParams.set('boss_embed', '1');
    if (res.tabId) {
      u.searchParams.set('tab', res.tabId);
      u.hash = `#${res.tabId}`;
    }
    return { baseUrl, iframeUrl: u.toString(), targetOrigin: u.origin };
  } catch {
    return { baseUrl, iframeUrl: res.url, targetOrigin: location.origin };
  }
}

function withUpdatedLangAndTab(rawUrl: string, lang: 'zh' | 'en', tabId?: string): string {
  try {
    const u = new URL(rawUrl, location.origin);
    u.searchParams.set('lang', studioLangTag(lang));
    u.searchParams.set('boss_embed', '1');
    if (tabId) {
      u.searchParams.set('tab', tabId);
      u.hash = `#${tabId}`;
    }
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
  const [instance, setInstance] = useState<MountedStudioInstance | null>(null);
  const [frameReady, setFrameReady] = useState(false);
  const [booting, setBooting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedState, setSavedState] = useState<SavedState | null>(null);
  const [formats, setFormats] = useState<ExportFormatItem[]>([]);
  const [commentsOpen, setCommentsOpen] = useState(false);

  // Source mode state
  const [sourceDraft, setSourceDraft] = useState(markdown);
  const [savingSource, setSavingSource] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const targetOriginRef = useRef<string>('*');
  const bridgeRef = useRef<ReturnType<typeof createStudioBridge> | null>(null);
  const readyTimerRef = useRef<number | null>(null);
  const instanceRef = useRef<MountedStudioInstance | null>(null);
  instanceRef.current = instance;
  const frameReadyRef = useRef(false);
  frameReadyRef.current = frameReady;
  const activeTabIdRef = useRef<string | null>(null);
  const pendingTabIdRef = useRef<string | null>(null);
  const openLiveDocRef = useRef(openLiveDoc);
  openLiveDocRef.current = openLiveDoc;
  const openSeqRef = useRef(0);

  const clearReadyTimer = useCallback(() => {
    if (readyTimerRef.current !== null) {
      window.clearTimeout(readyTimerRef.current);
      readyTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    setSourceDraft(markdown);
  }, [docKey]);

  useEffect(() => {
    if (mode !== 'source') {
      setSourceDraft(markdown);
    }
  }, [markdown, mode]);

  // Attach single persistent Studio postMessage bridge
  useEffect(() => {
    const bridge = createStudioBridge(
      () => iframeRef.current,
      () => targetOriginRef.current,
      () => useAppStore.getState().theme,
      () => useAppStore.getState().lang,
      {
        onReady: () => {
          clearReadyTimer();
          setFrameReady(true);
          if (pendingTabIdRef.current) {
            const target = pendingTabIdRef.current;
            pendingTabIdRef.current = null;
            bridge.gotoDoc(`#${target}`);
          }
        },
        onSaved: (state) => setSavedState(state),
        onFormats: (items) => setFormats(items),
        onCommentsReport: (c) => {
          if (typeof c.open === 'boolean') setCommentsOpen(c.open);
        },
        onExportState: (_req, state, reason) => {
          if (state === 'failed' || state === 'unsupported' || state === 'busy') {
            pushToast(reason || `Export ${state}`, 'warn');
          }
        },
      },
    );
    bridgeRef.current = bridge;
    const detach = bridge.attach();
    return () => {
      clearReadyTimer();
      detach();
    };
  }, [clearReadyTimer, pushToast]);

  const switchToDoc = useCallback(async (forceRemount = false) => {
    const seq = ++openSeqRef.current;
    setError(null);
    if (!instanceRef.current || forceRemount) {
      setBooting(true);
    }

    try {
      const currentLang = useAppStore.getState().lang;
      const res = await openLiveDocRef.current(studioLangTag(currentLang));
      if (seq !== openSeqRef.current) return;
      if (res.serverKind === 'static-fallback') {
        throw new Error(translate(currentLang, 'editorOffline'));
      }

      const { baseUrl, iframeUrl, targetOrigin } = buildInitialIframeUrl(res, currentLang);
      activeTabIdRef.current = res.tabId;

      // TRUE SINGLE-INSTANCE REUSE: same Studio workspace doc -> just switch tab via postMessage!
      if (!forceRemount && instanceRef.current && instanceRef.current.baseUrl === baseUrl) {
        setBooting(false);
        if (frameReadyRef.current) {
          bridgeRef.current?.gotoDoc(`#${res.tabId}`);
        } else {
          pendingTabIdRef.current = res.tabId;
        }
        return;
      }

      // First mount (or workspace changed / explicit reload)
      clearReadyTimer();
      setFrameReady(false);
      targetOriginRef.current = targetOrigin;
      pendingTabIdRef.current = null;
      setInstance({
        baseUrl,
        iframeUrl,
        targetOrigin,
        lang: currentLang,
        title: res.title,
      });
    } catch (err) {
      if (seq !== openSeqRef.current) return;
      setError(
        err instanceof Error ? err.message : translate(useAppStore.getState().lang, 'editorOffline'),
      );
    } finally {
      if (seq === openSeqRef.current) {
        setBooting(false);
      }
    }
  }, [clearReadyTimer]);

  // Switch tab in-place whenever docKey changes (never destroys mounted iframe!)
  useEffect(() => {
    if (mode === 'live') {
      void switchToDoc(false);
    }
  }, [docKey, mode, switchToDoc]);

  // Sync theme live into the single mounted iframe
  useEffect(() => {
    bridgeRef.current?.syncTheme();
  }, [theme]);

  // Reload iframe only when UI language itself changes
  useEffect(() => {
    if (!instance || instance.lang === lang) return;
    setFrameReady(false);
    setInstance((prev) =>
      prev
        ? {
            ...prev,
            lang,
            iframeUrl: withUpdatedLangAndTab(prev.iframeUrl, lang, activeTabIdRef.current ?? undefined),
          }
        : null,
    );
  }, [lang, instance]);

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
    if (!iframeRef.current || !instance) {
      void switchToDoc(true);
      return;
    }
    setFrameReady(false);
    const nextUrl = withUpdatedLangAndTab(
      instance.iframeUrl,
      useAppStore.getState().lang,
      activeTabIdRef.current ?? undefined,
    );
    iframeRef.current.src = nextUrl;
  };

  const sourceDirty = sourceDraft !== markdown;
  const exportItems = formats.map((f) => ({
    label: f.label || f.format.toUpperCase(),
    isDisabled: f.disabled,
    onClick: () => bridgeRef.current?.requestExport(f.format, f.variants?.[0]?.id),
  }));

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Slim toolbar: left collapse | mode switch + quiet save status | comments + history + export + reload + right collapse */}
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

          {mode === 'live' && savedState ? (
            <SavedStatusText state={savedState} />
          ) : null}

          {mode === 'source' && sourceDirty ? (
            <SavedStatusText state="unsaved" />
          ) : null}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {mode === 'live' ? (
            <>
              <IconButton
                variant={commentsOpen ? 'secondary' : 'ghost'}
                size="sm"
                label={t('commentsPane')}
                tooltip={t('commentsPane')}
                icon={<MessageSquareIcon size={14} />}
                onClick={() => bridgeRef.current?.sendCommentsList(!commentsOpen)}
              />
              <IconButton
                variant="ghost"
                size="sm"
                label={t('historyArchive')}
                tooltip={t('historyArchive')}
                icon={<RotateCcwIcon size={14} />}
                onClick={() => bridgeRef.current?.toggleHistory()}
              />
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

      {/* Main surface: ONE persistent iframe stays alive across all doc switches & mode toggles */}
      <div className="flex-1 relative min-h-0 overflow-hidden bg-[var(--color-background-surface)]">
        <div
          className={`absolute inset-0 ${mode === 'live' ? 'visible opacity-100' : 'invisible opacity-0 pointer-events-none'}`}
        >
          {instance ? (
            <>
              {!frameReady ? (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--color-background-body)]/85 backdrop-blur-xs gap-2.5 pointer-events-none">
                  <Spinner size="sm" aria-label={t('loadingEditor')} />
                  <Text type="supporting" size="sm" color="secondary">
                    {t('loadingEditor')}
                  </Text>
                </div>
              ) : null}
              <iframe
                ref={iframeRef}
                key={instance.iframeUrl}
                src={instance.iframeUrl}
                title={instance.title}
                onLoad={() => {
                  bridgeRef.current?.handleLoad();
                  clearReadyTimer();
                  readyTimerRef.current = window.setTimeout(() => {
                    readyTimerRef.current = null;
                    setFrameReady(true);
                    if (pendingTabIdRef.current) {
                      const target = pendingTabIdRef.current;
                      pendingTabIdRef.current = null;
                      bridgeRef.current?.gotoDoc(`#${target}`);
                    }
                  }, 450);
                }}
                className="w-full h-full border-0 block bg-[var(--color-background-surface)]"
                allow="clipboard-read; clipboard-write"
              />
            </>
          ) : booting ? (
            <div className="absolute inset-0 flex items-center justify-center gap-2.5 bg-[var(--color-background-body)]">
              <Spinner size="sm" aria-label={t('loadingEditor')} />
              <Text type="supporting" size="sm" color="secondary">
                {t('loadingEditor')}
              </Text>
            </div>
          ) : error ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center gap-3 bg-[var(--color-background-body)]">
              <Text size="sm" color="secondary">
                {error}
              </Text>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  label={t('retry')}
                  onClick={() => void switchToDoc(true)}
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
