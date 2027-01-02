import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Link } from '@astryxdesign/core/Link';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import type { ArtifactOpenResponse, ArtifactScope } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { translate } from '../lib/i18n.ts';
import { navigate, specHref, workspaceHref } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import { AskPane } from '../components/AskPane.tsx';
import {
  createStudioBridge,
  type ExportFormatItem,
  type InspectedElement,
  type SavedState,
} from '../components/StudioBridge.ts';
import { ArtifactTypeIcon, SavedStatusText, ScopeBadge } from '../components/UiPrimitives.tsx';
import {
  ChevronRightIcon,
  DownloadIcon,
  ExternalLinkIcon,
  InspectElementIcon,
  MessageSquareIcon,
  RotateCwIcon,
} from '../components/Icons.tsx';

export function ArtifactHost({
  wid,
  workspaceName,
  scope,
  slug,
  specName,
  refreshToken,
}: {
  wid: string;
  workspaceName: string;
  scope: ArtifactScope;
  slug: string;
  specName?: string;
  refreshToken: number;
}) {
  const t = useT();
  const theme = useAppStore((s) => s.theme);
  const lang = useAppStore((s) => s.lang);
  const pushToast = useAppStore((s) => s.pushToast);

  const [opened, setOpened] = useState<ArtifactOpenResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedState, setSavedState] = useState<SavedState | null>(null);
  const [formats, setFormats] = useState<ExportFormatItem[]>([]);
  const [askOpen, setAskOpen] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [selectedElement, setSelectedElement] = useState<InspectedElement | null>(null);
  const [openCommentCount, setOpenCommentCount] = useState(0);
  const [frameReady, setFrameReady] = useState(false);
  const [liveTitle, setLiveTitle] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const targetOriginRef = useRef<string>('*');
  const bridgeRef = useRef<ReturnType<typeof createStudioBridge> | null>(null);
  const readyTimerRef = useRef<number | null>(null);
  const loadedLangRef = useRef<'zh' | 'en'>(useAppStore.getState().lang);

  const clearReadyTimer = () => {
    if (readyTimerRef.current !== null) {
      window.clearTimeout(readyTimerRef.current);
      readyTimerRef.current = null;
    }
  };

  const studioLangTag = (l: 'zh' | 'en') => (l === 'zh' ? 'zh-Hans' : 'en');

  const withLangParam = (rawUrl: string, l: 'zh' | 'en'): string => {
    try {
      const u = new URL(rawUrl, location.origin);
      u.searchParams.set('lang', studioLangTag(l));
      return u.toString();
    } catch {
      return rawUrl;
    }
  };

  const buildIframeUrl = (res: ArtifactOpenResponse, l: 'zh' | 'en'): string => {
    if (res.serverKind === 'static-fallback') return withLangParam(res.url, l);
    try {
      const u = new URL(res.url, location.origin);
      // Always align with the active shell origin (e.g. localhost vs 127.0.0.1) so postMessage is never dropped.
      u.searchParams.set('open_artifacts_shell', location.origin);
      if (!u.searchParams.has('open_artifacts_id')) {
        u.searchParams.set('open_artifacts_id', res.artifact.id);
      }
      u.searchParams.set('lang', studioLangTag(l));
      return u.toString();
    } catch {
      return res.url;
    }
  };

  const load = useCallback(async () => {
    clearReadyTimer();
    setLoading(true);
    setError(null);
    setFrameReady(false);
    try {
      const res = await api.openArtifact(wid, scope, slug, specName);
      const currentLang = useAppStore.getState().lang;
      loadedLangRef.current = currentLang;
      const iframeUrl = buildIframeUrl(res, currentLang);
      setOpened({ ...res, url: iframeUrl });
      setLiveTitle(res.artifact.title);
      try {
        targetOriginRef.current = new URL(iframeUrl, location.origin).origin;
      } catch {
        targetOriginRef.current = location.origin;
      }
    } catch (err) {
      const fallbackMsg = translate(useAppStore.getState().lang, 'editorOffline');
      setError(err instanceof Error ? err.message : fallbackMsg);
    } finally {
      setLoading(false);
    }
  }, [wid, scope, slug, specName]);

  useEffect(() => {
    void load();
    return clearReadyTimer;
  }, [load]);

  // Keep lightweight open-comment badge count in sync even while AskPane is collapsed
  useEffect(() => {
    let cancelled = false;
    void api
      .listComments(wid, scope, slug, specName)
      .then((res) => {
        if (!cancelled) {
          setOpenCommentCount(res.threads.filter((th) => th.status === 'open').length);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [wid, scope, slug, specName, refreshToken, askOpen]);

  // Attach Open-Artifacts postMessage protocol bridge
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
        onTitle: (title) => setLiveTitle(title),
        onSaved: (state) => setSavedState(state),
        onFormats: (items) => setFormats(items),
        onCommentSummon: () => setAskOpen(true),
        onElementPicked: (el) => {
          setInspecting(false);
          setSelectedElement(el);
          setAskOpen(true);
        },
        onInspectCancelled: () => setInspecting(false),
        onClose: () => navigate(workspaceHref(wid, 'artifacts')),
        onExportState: (_req, state, reason) => {
          if (state === 'failed' || state === 'unsupported' || state === 'busy') {
            pushToast(reason || `Export ${state}`, 'warn');
          }
        },
      },
    );
    bridgeRef.current = bridge;
    return bridge.attach();
  }, [wid, pushToast]);

  // Sync theme into embedded Studio iframe
  useEffect(() => {
    bridgeRef.current?.syncTheme();
  }, [theme]);

  // Reload iframe with matching ?lang=zh-Hans / ?lang=en when user toggles language
  useEffect(() => {
    if (!opened || loadedLangRef.current === lang) return;
    loadedLangRef.current = lang;
    const nextUrl = withLangParam(opened.url, lang);
    setFrameReady(false);
    setOpened((prev) => (prev ? { ...prev, url: nextUrl } : prev));
  }, [lang, opened]);

  const handleReload = () => {
    if (!iframeRef.current || !opened) return;
    setInspecting(false);
    setFrameReady(false);
    iframeRef.current.src = opened.url;
  };

  const canInspectElement = opened?.artifact.type === 'page' && opened.serverKind === 'frame-host';

  const handleToggleInspect = () => {
    if (!canInspectElement) return;
    const next = !inspecting;
    setInspecting(next);
    bridgeRef.current?.setElementInspect(next);
  };

  const handleExport = (format: string, variant?: string) => {
    bridgeRef.current?.requestExport(format, variant);
  };

  const exportItems =
    formats.length > 0
      ? formats.map((f) => ({
          label: f.label || f.format.toUpperCase(),
          isDisabled: f.disabled,
          onClick: () => handleExport(f.format, f.variants?.[0]?.id),
        }))
      : [
          {
            label: 'PNG / PDF / Source',
            onClick: () => handleExport('png'),
          },
        ];

  const displayTitle = liveTitle || opened?.artifact.title || slug;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Minimal Studio host chrome */}
      <div className="h-11 shrink-0 px-4 border-b border-[var(--color-border)] bg-[var(--color-background-surface)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 min-w-0">
          <Link
            href={workspaceHref(wid, 'artifacts')}
            onClick={(e) => {
              e.preventDefault();
              navigate(workspaceHref(wid, 'artifacts'));
            }}
          >
            <span className="text-[12.5px] text-[var(--color-text-secondary)] truncate max-w-[140px] block">
              {workspaceName}
            </span>
          </Link>
          <ChevronRightIcon size={13} className="text-[var(--color-icon-secondary)] shrink-0" />
          {scope === 'spec' && specName ? (
            <>
              <Link
                href={specHref(wid, specName)}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(specHref(wid, specName));
                }}
              >
                <span className="font-mono text-[12px] truncate max-w-[160px] block">
                  {specName}
                </span>
              </Link>
              <ChevronRightIcon size={13} className="text-[var(--color-icon-secondary)] shrink-0" />
            </>
          ) : (
            <>
              <ScopeBadge scope="project" />
              <ChevronRightIcon size={13} className="text-[var(--color-icon-secondary)] shrink-0" />
            </>
          )}
          <div className="flex items-center gap-1.5 min-w-0">
            {opened ? (
              <span className="text-[var(--color-icon-primary)] shrink-0">
                <ArtifactTypeIcon type={opened.artifact.type} size={15} />
              </span>
            ) : null}
            <Text size="sm" weight="semibold" maxLines={1}>
              {displayTitle}
            </Text>
          </div>
          {savedState ? (
            <span className="ml-2 hidden sm:inline-flex items-center">
              <SavedStatusText state={savedState} />
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <DropdownMenu
            placement="below"
            alignment="end"
            menuWidth={180}
            button={{
              variant: 'secondary',
              size: 'sm',
              label: t('export'),
              icon: <DownloadIcon size={14} />,
            }}
            items={exportItems}
          />

          <IconButton
            variant="ghost"
            size="sm"
            label={t('reloadEditor')}
            tooltip={t('reloadEditor')}
            icon={<RotateCwIcon size={15} />}
            onClick={handleReload}
          />

          {opened?.url ? (
            <IconButton
              variant="ghost"
              size="sm"
              label={t('openRaw')}
              tooltip={t('openRaw')}
              href={opened.url}
              target="_blank"
              rel="noopener noreferrer"
              icon={<ExternalLinkIcon size={15} />}
            />
          ) : null}

          {canInspectElement ? (
            <IconButton
              variant={inspecting ? 'primary' : 'ghost'}
              size="sm"
              label={inspecting ? t('inspectElementActive') : t('inspectElement')}
              tooltip={inspecting ? t('inspectElementActive') : t('inspectElement')}
              icon={<InspectElementIcon size={15} />}
              onClick={handleToggleInspect}
            />
          ) : null}

          <Button
            variant={askOpen ? 'primary' : 'secondary'}
            size="sm"
            icon={<MessageSquareIcon size={15} />}
            label={openCommentCount > 0 ? `${t('commentsPane')} (${openCommentCount})` : t('commentsPane')}
            onClick={() => setAskOpen((o) => !o)}
          />
        </div>
      </div>

      {/* Main split: Live editor iframe + collapsible Ask/Comments Pane */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 relative min-w-0 bg-[var(--color-background-body)]">
          {loading ? (
            <div className="h-full flex items-center justify-center gap-2.5">
              <Spinner size="md" aria-label={t('loadingEditor')} />
              <Text type="supporting" color="secondary">
                {t('loadingEditor')}
              </Text>
            </div>
          ) : error ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 p-6 text-center">
              <span className="text-[14px] font-semibold text-[var(--color-text-error)]">
                {t('editorOffline')}
              </span>
              <Text type="supporting" size="xsm" color="secondary">
                <span className="font-mono">{error}</span>
              </Text>
              <Button variant="secondary" size="sm" label={t('retry')} onClick={() => void load()} />
            </div>
          ) : opened ? (
            <>
              <iframe
                ref={iframeRef}
                name="open-artifacts-shell"
                src={opened.url}
                title={displayTitle}
                onLoad={() => {
                  bridgeRef.current?.handleLoad();
                  clearReadyTimer();
                  if (opened.serverKind === 'static-fallback') {
                    setFrameReady(true);
                  } else {
                    readyTimerRef.current = window.setTimeout(() => setFrameReady(true), 2500);
                  }
                }}
                className="w-full h-full border-0 block"
                allow="clipboard-read; clipboard-write; fullscreen"
              />
              {!frameReady ? (
                <div className="pointer-events-none absolute top-3 right-3 px-2.5 py-1 rounded-[var(--radius-md)] bg-[var(--color-background-surface)] shadow-[var(--shadow-sm)] flex items-center gap-2">
                  <Spinner size="sm" aria-label={t('loadingEditor')} />
                  <Text type="supporting" size="xsm" color="secondary">
                    {t('loadingEditor')}
                  </Text>
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        {askOpen ? (
          <AskPane
            wid={wid}
            scope={scope}
            slug={slug}
            specName={specName}
            refreshToken={refreshToken}
            canInspect={canInspectElement}
            inspecting={inspecting}
            selectedElement={selectedElement}
            onToggleInspect={handleToggleInspect}
            onClearElement={() => setSelectedElement(null)}
            onClose={() => {
              if (inspecting) {
                setInspecting(false);
                bridgeRef.current?.setElementInspect(false);
              }
              setAskOpen(false);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
