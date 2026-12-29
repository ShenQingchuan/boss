/**
 * Unified Notion-style live WYSIWYG Markdown editor backed by Studio's `docs` engine.
 * Opens the real `.md` file through Boss Web's Shadow Doc Bridge so edits sync straight back to
 * `.agents/specs/...` or `.agents/engineering/...` with inline comments & Ask Agent support,
 * plus an optional raw Markdown source mode for Mermaid fences or exact raw edits.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { IconButton } from '@astryxdesign/core/IconButton';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import type { MarkdownDocOpenResponse } from '../../shared/types.ts';
import { translate } from '../lib/i18n.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import {
  createStudioBridge,
  type ExportFormatItem,
  type SavedState,
} from './StudioBridge.ts';
import {
  DownloadIcon,
  FileCodeIcon,
  FileTextIcon,
  RotateCwIcon,
  SaveIcon,
} from './Icons.tsx';

type EditorMode = 'live' | 'source';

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
  /** Unique key per file (e.g. `spec:checkout:README.md` or `eng:auth:adr/001.md`) */
  docKey: string;
  markdown: string;
  openLiveDoc: (lang: string) => Promise<MarkdownDocOpenResponse>;
  onSaveSource: (nextMarkdown: string) => Promise<void>;
  onReloadSource?: () => Promise<string | void>;
}) {
  const t = useT();
  const theme = useAppStore((s) => s.theme);
  const lang = useAppStore((s) => s.lang);
  const pushToast = useAppStore((s) => s.pushToast);

  const [mode, setMode] = useState<EditorMode>('live');
  const [opened, setOpened] = useState<MarkdownDocOpenResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [frameReady, setFrameReady] = useState(false);
  const [savedState, setSavedState] = useState<SavedState | null>(null);
  const [formats, setFormats] = useState<ExportFormatItem[]>([]);

  // Source mode state
  const [sourceDraft, setSourceDraft] = useState(markdown);
  const [savingSource, setSavingSource] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const targetOriginRef = useRef<string>('*');
  const bridgeRef = useRef<ReturnType<typeof createStudioBridge> | null>(null);
  const readyTimerRef = useRef<number | null>(null);
  const loadedLangRef = useRef<'zh' | 'en'>(useAppStore.getState().lang);
  const openLiveDocRef = useRef(openLiveDoc);
  openLiveDocRef.current = openLiveDoc;

  const clearReadyTimer = () => {
    if (readyTimerRef.current !== null) {
      window.clearTimeout(readyTimerRef.current);
      readyTimerRef.current = null;
    }
  };

  useEffect(() => {
    setSourceDraft(markdown);
  }, [docKey]);

  useEffect(() => {
    if (mode !== 'source') {
      setSourceDraft(markdown);
    }
  }, [markdown, mode]);

  const loadLive = useCallback(async () => {
    clearReadyTimer();
    setLoading(true);
    setError(null);
    setFrameReady(false);
    setSavedState(null);
    try {
      const currentLang = useAppStore.getState().lang;
      loadedLangRef.current = currentLang;
      const res = await openLiveDocRef.current(studioLangTag(currentLang));
      if (res.serverKind === 'static-fallback') {
        throw new Error(translate(currentLang, 'editorOffline'));
      }
      const iframeUrl = buildIframeUrl(res, currentLang);
      setOpened({ ...res, url: iframeUrl });
      try {
        targetOriginRef.current = new URL(iframeUrl, location.origin).origin;
      } catch {
        targetOriginRef.current = location.origin;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : translate(useAppStore.getState().lang, 'editorOffline'));
      setOpened(null);
    } finally {
      setLoading(false);
    }
  }, [docKey]);

  useEffect(() => {
    if (mode === 'live') {
      void loadLive();
    }
    return clearReadyTimer;
  }, [docKey, mode, loadLive]);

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
        },
        onSaved: (state) => setSavedState(state),
        onFormats: (items) => setFormats(items),
        onExportState: (_req, state, reason) => {
          if (state === 'failed' || state === 'unsupported' || state === 'busy') {
            pushToast(reason || `Export ${state}`, 'warn');
          }
        },
      },
    );
    bridgeRef.current = bridge;
    return bridge.attach();
  }, [pushToast]);

  useEffect(() => {
    bridgeRef.current?.syncTheme();
  }, [theme]);

  useEffect(() => {
    if (mode !== 'live' || !opened || loadedLangRef.current === lang) return;
    loadedLangRef.current = lang;
    const nextUrl = withLangParam(opened.url, lang);
    setFrameReady(false);
    setOpened((prev) => (prev ? { ...prev, url: nextUrl } : prev));
  }, [lang, mode, opened]);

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
    if (!iframeRef.current || !opened) return;
    setFrameReady(false);
    iframeRef.current.src = opened.url;
  };

  const sourceDirty = sourceDraft !== markdown;
  const savedBadgeVariant =
    savedState === 'unsaved'
      ? 'error'
      : savedState === 'saved'
        ? 'success'
        : savedState === 'saving' || savedState === 'reconnecting'
          ? 'warning'
          : 'neutral';

  const exportItems = formats.map((f) => ({
    label: f.label || f.format.toUpperCase(),
    isDisabled: f.disabled,
    onClick: () => bridgeRef.current?.requestExport(f.format, f.variants?.[0]?.id),
  }));

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Slim editor mode & status bar */}
      <div className="h-10 shrink-0 px-4 border-b border-[var(--color-border)] bg-[var(--color-background-surface)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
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
            <Badge
              variant={savedBadgeVariant}
              label={t(`saveState_${savedState}` as const)}
            />
          ) : null}

          {mode === 'source' && sourceDirty ? (
            <Badge variant="warning" label={t('unsavedChanges')} />
          ) : null}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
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
        </div>
      </div>

      {/* Main editor surface */}
      {mode === 'live' ? (
        <div className="flex-1 relative min-h-0 bg-[var(--color-background-body)]">
          {loading ? (
            <div className="absolute inset-0 flex items-center justify-center gap-2.5">
              <Spinner size="sm" aria-label={t('loadingEditor')} />
              <Text type="supporting" size="sm" color="secondary">
                {t('loadingEditor')}
              </Text>
            </div>
          ) : error || !opened ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center gap-3">
              <Text size="sm" color="secondary">
                {error || t('editorOffline')}
              </Text>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" label={t('retry')} onClick={() => void loadLive()} />
                <Button
                  variant="ghost"
                  size="sm"
                  label={t('editorModeSource')}
                  onClick={() => setMode('source')}
                />
              </div>
            </div>
          ) : (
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
                key={opened.url}
                src={opened.url}
                title={opened.title}
                onLoad={() => {
                  bridgeRef.current?.handleLoad();
                  clearReadyTimer();
                  readyTimerRef.current = window.setTimeout(() => setFrameReady(true), 700);
                }}
                className="w-full h-full border-0 block bg-[var(--color-background-surface)]"
                allow="clipboard-read; clipboard-write"
              />
            </>
          )}
        </div>
      ) : (
        <div
          className="flex-1 overflow-y-auto bw-scroll p-5 bg-[var(--color-background-surface)]"
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
              e.preventDefault();
              if (sourceDirty) void handleSaveSource();
            }
          }}
        >
          <div className="max-w-[820px] mx-auto space-y-2.5">
            <Text type="supporting" size="xsm" color="secondary">
              {t('editorSourceHint')}
            </Text>
            <TextArea
              label={t('editorModeSource')}
              isLabelHidden
              value={sourceDraft}
              onChange={(val) => setSourceDraft(val)}
              isDisabled={savingSource}
              rows={28}
              width="100%"
              controlClassName="bw-app-textarea"
            />
          </div>
        </div>
      )}
    </div>
  );
}
