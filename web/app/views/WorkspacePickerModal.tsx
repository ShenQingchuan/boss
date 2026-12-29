import { useCallback, useEffect, useState } from 'react';
import { BreadcrumbItem, Breadcrumbs } from '@astryxdesign/core/Breadcrumbs';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { IconButton } from '@astryxdesign/core/IconButton';
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Toolbar } from '@astryxdesign/core/Toolbar';
import type { FsBrowseResponse, FsDirEntry, FsFavorite } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import {
  ArrowLeftIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  FolderCodeIcon,
  FolderIcon,
  HardDriveIcon,
  HomeIcon,
  MonitorIcon,
  PencilLineIcon,
  SearchIcon,
} from '../components/Icons.tsx';

function favoriteIcon(fav: FsFavorite) {
  const id = fav.id.toLowerCase();
  if (id.includes('home')) return <HomeIcon size={15} />;
  if (id.includes('desktop')) return <MonitorIcon size={15} />;
  if (id.includes('document')) return <FileTextIcon size={15} />;
  if (id.includes('download')) return <DownloadIcon size={15} />;
  if (id.includes('research') || id.includes('project') || id.includes('code') || id.includes('dev') || id.includes('work')) {
    return <FolderCodeIcon size={15} />;
  }
  return <HardDriveIcon size={15} />;
}

function formatDate(iso: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export function WorkspacePickerModal({
  open,
  onClose,
  onRegistered,
}: {
  open: boolean;
  onClose: () => void;
  onRegistered: (workspaceId: string) => Promise<void>;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);

  const [data, setData] = useState<FsBrowseResponse | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [selectedEntry, setSelectedEntry] = useState<FsDirEntry | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [filter, setFilter] = useState('');
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadDir = useCallback(
    async (targetPath?: string, opts?: { pushHistory?: boolean; hidden?: boolean; q?: string }) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.browseFs({
          path: targetPath,
          showHidden: opts?.hidden ?? showHidden,
          query: (opts?.q ?? filter).trim() || undefined,
        });
        setData((prev) => {
          if (opts?.pushHistory && prev && prev.path !== res.path) {
            setHistory((h) => [...h.slice(-20), prev.path]);
          }
          return res;
        });
        setPathDraft(res.path);
        setSelectedEntry(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : t('finderLoadFailed'));
      } finally {
        setLoading(false);
      }
    },
    [showHidden, filter, t],
  );

  useEffect(() => {
    if (!open) return;
    setHistory([]);
    setFilter('');
    setDisplayName('');
    setEditingPath(false);
    setSelectedEntry(null);
    void loadDir(undefined, { hidden: showHidden, q: '' });
  }, [open]);

  const navigateTo = (targetPath: string) => {
    setEditingPath(false);
    setFilter('');
    void loadDir(targetPath, { pushHistory: true, q: '' });
  };

  const handleBack = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFilter('');
    void loadDir(prev, { q: '' });
  };

  const handleUp = () => {
    if (!data?.parent) return;
    navigateTo(data.parent);
  };

  const handleToggleHidden = () => {
    const next = !showHidden;
    setShowHidden(next);
    void loadDir(data?.path, { hidden: next });
  };

  const handleFilterChange = (val: string) => {
    setFilter(val);
    void loadDir(data?.path, { q: val });
  };

  const handleSubmitPath = () => {
    const trimmed = pathDraft.trim();
    if (!trimmed) return;
    navigateTo(trimmed);
  };

  const targetPath = selectedEntry?.path ?? data?.path ?? '';
  const targetName =
    selectedEntry?.name ??
    data?.breadcrumbs[data.breadcrumbs.length - 1]?.name ??
    targetPath;

  const handleRegister = async () => {
    if (!targetPath || submitting) return;
    setSubmitting(true);
    try {
      const res = await api.registerWorkspace(targetPath, displayName.trim() || undefined);
      onClose();
      await onRegistered(res.workspace.id);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const visibleBreadcrumbs = data?.breadcrumbs.slice(-4) ?? [];

  return (
    <Dialog
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      width={880}
      maxHeight="86dvh"
      purpose="form"
      padding={0}
    >
      <div className="flex flex-col h-[580px] max-h-[84dvh] min-h-0">
        {/* Header */}
        <div className="px-5 pt-4 pb-2 shrink-0">
          <DialogHeader
            title={t('registerWorkspaceTitle')}
            onOpenChange={(next) => {
              if (!next) onClose();
            }}
          />
        </div>

        {/* Finder Toolbar */}
        <div className="shrink-0 border-t border-b border-[var(--color-border)] bg-[var(--color-background-surface)]">
          <Toolbar
            label="Directory browser toolbar"
            size="sm"
            startContent={
              <div className="flex items-center gap-1">
                <IconButton
                  variant="ghost"
                  size="sm"
                  label={t('finderBack')}
                  tooltip={t('finderBack')}
                  isDisabled={history.length === 0}
                  icon={<ArrowLeftIcon size={15} />}
                  onClick={handleBack}
                />
                <IconButton
                  variant="ghost"
                  size="sm"
                  label={t('finderUp')}
                  tooltip={t('finderUp')}
                  isDisabled={!data?.parent}
                  icon={<ArrowUpIcon size={15} />}
                  onClick={handleUp}
                />
              </div>
            }
            centerContent={
              editingPath ? (
                <div className="flex items-center gap-1.5 w-full min-w-[240px] max-w-[440px]">
                  <div className="flex-1 min-w-0">
                    <TextInput
                      size="sm"
                      label={t('finderEditPath')}
                      isLabelHidden
                      hasAutoFocus
                      value={pathDraft}
                      onChange={(v) => setPathDraft(v)}
                      onEnter={handleSubmitPath}
                      placeholder={t('projectDirPlaceholder')}
                      width="100%"
                    />
                  </div>
                  <Button size="sm" variant="secondary" label={t('finderOpenFolder')} onClick={handleSubmitPath} />
                </div>
              ) : (
                <div className="flex items-center gap-1.5 min-w-0 max-w-[460px]">
                  <Breadcrumbs variant="supporting" label="Path">
                    {visibleBreadcrumbs.map((bc, idx) => (
                      <BreadcrumbItem
                        key={bc.path}
                        isCurrent={idx === visibleBreadcrumbs.length - 1}
                        onClick={() => navigateTo(bc.path)}
                      >
                        {bc.path === '/' ? (
                          <span className="inline-flex items-center gap-1" aria-label="Root">
                            <HardDriveIcon size={13} />
                          </span>
                        ) : (
                          bc.name
                        )}
                      </BreadcrumbItem>
                    ))}
                  </Breadcrumbs>
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label={t('finderEditPath')}
                    tooltip={t('finderEditPath')}
                    icon={<PencilLineIcon size={13} />}
                    onClick={() => setEditingPath(true)}
                  />
                </div>
              )
            }
            endContent={
              <div className="flex items-center gap-1.5">
                <div className="w-[160px] hidden sm:block">
                  <TextInput
                    type="search"
                    size="sm"
                    label={t('finderFilterPlaceholder')}
                    isLabelHidden
                    hasClear
                    value={filter}
                    onChange={handleFilterChange}
                    placeholder={t('finderFilterPlaceholder')}
                    startIcon={<SearchIcon size={13} />}
                    width="100%"
                  />
                </div>
                <IconButton
                  variant={showHidden ? 'secondary' : 'ghost'}
                  size="sm"
                  label={showHidden ? t('finderHideHidden') : t('finderShowHidden')}
                  tooltip={showHidden ? t('finderHideHidden') : t('finderShowHidden')}
                  icon={showHidden ? <EyeIcon size={15} /> : <EyeOffIcon size={15} />}
                  onClick={handleToggleHidden}
                />
              </div>
            }
          />
        </div>

        {/* 3-pane Finder Body: Favorites | Folder List | Metadata Inspector */}
        <div className="flex-1 flex min-h-0 overflow-hidden bg-[var(--color-background-surface)]">
          {/* Favorites Sidebar */}
          <aside className="w-[172px] shrink-0 border-r border-[var(--color-border)] bg-[var(--color-background-muted)] overflow-y-auto bw-scroll p-2.5 space-y-1">
            <div className="px-2 pt-1 pb-1.5">
              <Text type="supporting" size="xsm" weight="semibold" color="secondary">
                {t('finderFavorites')}
              </Text>
            </div>
            {(data?.favorites ?? []).map((fav) => {
              const active = data?.path === fav.path;
              return (
                <button
                  key={fav.id}
                  type="button"
                  data-active={active ? 'true' : 'false'}
                  onClick={() => navigateTo(fav.path)}
                  className="bw-list-row w-full flex items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-left text-[13px] text-[var(--color-text-primary)]"
                >
                  <span className="text-[var(--color-icon-secondary)] shrink-0">
                    {favoriteIcon(fav)}
                  </span>
                  <span className="truncate">{fav.label}</span>
                </button>
              );
            })}
          </aside>

          {/* Directory Listing */}
          <div className="flex-1 min-w-0 overflow-y-auto bw-scroll p-2">
            {loading ? (
              <div className="h-full flex items-center justify-center gap-2">
                <Spinner size="sm" aria-label={t('loading')} />
                <Text type="supporting" size="xsm" color="secondary">
                  {t('loading')}
                </Text>
              </div>
            ) : error ? (
              <div className="h-full flex flex-col items-center justify-center gap-2 p-6 text-center">
                <span className="text-[13px] font-medium text-[var(--color-text-error)]">
                  {error}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  label={t('finderBack')}
                  onClick={() => void loadDir(undefined)}
                />
              </div>
            ) : (data?.entries.length ?? 0) === 0 ? (
              <div className="h-full flex items-center justify-center p-6 text-center">
                <Text type="supporting" size="xsm" color="secondary">
                  {t('finderEmptyDir')}
                </Text>
              </div>
            ) : (
              <div className="space-y-0.5">
                {data?.entries.map((entry) => {
                  const selected = selectedEntry?.path === entry.path;
                  return (
                    <button
                      key={entry.path}
                      type="button"
                      data-active={selected ? 'true' : 'false'}
                      onClick={() => setSelectedEntry(entry)}
                      onDoubleClick={() => navigateTo(entry.path)}
                      className="group bw-list-row w-full flex items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
                    >
                      <span className="shrink-0">
                        <FolderIcon size={17} />
                      </span>
                      <span className="text-[13.5px] font-medium text-[var(--color-text-primary)] truncate flex-1 min-w-0">
                        {entry.name}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="hidden sm:inline text-[11.5px] text-[var(--color-text-secondary)] bw-tabular">
                          {formatDate(entry.updatedAt)}
                        </span>
                        <span className="text-[var(--color-text-disabled)] opacity-0 group-hover:opacity-70 transition-opacity [&_.kubai-icon]:!text-[var(--color-text-secondary)]" style={{ ['--ki-c' as string]: 'var(--color-text-secondary)', ['--ki-e' as string]: 'var(--color-text-secondary)' }}>
                          <ChevronRightIcon size={13} />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Inspector Pane (Astryx file-explorer pattern) */}
          <aside className="hidden md:flex w-[240px] shrink-0 border-l border-[var(--color-border)] bg-[var(--color-background-body)] flex-col p-4 gap-4 overflow-y-auto bw-scroll">
            <div className="flex flex-col items-center text-center gap-2 pt-2">
              <div className="h-14 w-14 rounded-[var(--radius-lg)] bg-[var(--color-background-surface)] border border-[var(--color-border)] shadow-[var(--shadow-sm)] flex items-center justify-center text-[var(--color-icon-primary)]">
                <FolderIcon size={28} />
              </div>
              <div className="space-y-0.5 w-full min-w-0">
                <div className="text-[13.5px] font-semibold text-[var(--color-text-primary)] truncate">
                  {targetName || '—'}
                </div>
                <Text type="supporting" size="xsm" color="secondary">
                  {selectedEntry ? t('finderSelectedFolder') : t('finderMetaPath')}
                </Text>
              </div>
            </div>

            <MetadataList columns="single" orientation="vertical">
              <MetadataListItem label={t('finderMetaPath')}>
                <span
                  className="font-mono text-[11px] leading-relaxed text-[var(--color-text-secondary)] break-words block"
                  title={targetPath || undefined}
                >
                  {targetPath ? targetPath.replace(/\//g, '/\u200B') : '—'}
                </span>
              </MetadataListItem>
              {selectedEntry ? (
                <MetadataListItem label={t('finderMetaUpdated')}>
                  <span className="bw-tabular text-[12px]">
                    {formatDate(selectedEntry.updatedAt)}
                  </span>
                </MetadataListItem>
              ) : null}
            </MetadataList>

            <div className="pt-1">
              <TextInput
                size="sm"
                label={t('workspaceNameLabel')}
                value={displayName}
                onChange={(v) => setDisplayName(v)}
                width="100%"
              />
            </div>
          </aside>
        </div>

        {/* Footer Action Bar */}
        <div className="shrink-0 px-5 py-3 border-t border-[var(--color-border)] bg-[var(--color-background-surface)] flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[11.5px] truncate text-[var(--color-text-secondary)]" title={targetPath}>
              {targetPath || '—'}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {selectedEntry ? (
              <Button
                variant="secondary"
                size="sm"
                label={t('finderOpenFolder')}
                onClick={() => navigateTo(selectedEntry.path)}
              />
            ) : null}
            <Button variant="secondary" size="sm" label={t('cancel')} onClick={onClose} />
            <Button
              variant="primary"
              size="sm"
              label={t('registerAction')}
              isDisabled={!targetPath}
              isLoading={submitting}
              onClick={() => void handleRegister()}
            />
          </div>
        </div>
      </div>
    </Dialog>
  );
}
