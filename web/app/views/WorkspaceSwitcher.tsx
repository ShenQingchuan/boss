import { lazy, Suspense, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { IconButton } from '@astryxdesign/core/IconButton';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Spinner } from '@astryxdesign/core/Spinner';
import type { WorkspaceSummary } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { navigate, workspaceHref } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';

const WorkspacePickerModal = lazy(() =>
  import('./WorkspacePickerModal.tsx').then((m) => ({ default: m.WorkspacePickerModal })),
);
import {
  ArrowUpRightIcon,
  FileTextIcon,
  FolderIcon,
  FolderPlusIcon,
  GitBranchIcon,
  KanbanIcon,
  LayersIcon,
  LayoutGridIcon,
  ListIcon,
  TrashIcon,
  TriangleAlertIcon,
} from '../components/Icons.tsx';

type ProjectsViewMode = 'grid' | 'list';
const VIEW_STORAGE_KEY = 'boss-web-projects-view';

function readInitialView(): ProjectsViewMode {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function shortenHomePath(dir: string): string {
  return dir.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');
}

export function WorkspaceSwitcher({
  workspaces,
  loading,
  onRefresh,
}: {
  workspaces: WorkspaceSummary[];
  loading: boolean;
  onRefresh: () => Promise<void>;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);

  const [modalOpen, setModalOpen] = useState(false);
  const [viewMode, setViewMode] = useState<ProjectsViewMode>(readInitialView);

  const handleViewChange = (next: string) => {
    const mode: ProjectsViewMode = next === 'list' ? 'list' : 'grid';
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
  };

  const handleRegistered = async (workspaceId: string) => {
    await onRefresh();
    navigate(workspaceHref(workspaceId, 'specs'));
  };

  const handleRemove = async (wid: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await api.deleteWorkspace(wid);
      await onRefresh();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    }
  };

  return (
    <main className="flex-1 overflow-y-auto bw-scroll px-6 py-9 md:px-10">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center justify-between gap-4 pb-5">
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] leading-[1.3] text-[var(--color-text-primary)] truncate">
            {t('workspaces')}
          </h1>
          <div className="flex items-center gap-2.5 shrink-0">
            {workspaces.length > 0 ? (
              <SegmentedControl
                size="sm"
                label={t('viewMode')}
                value={viewMode}
                onChange={handleViewChange}
              >
                <SegmentedControlItem
                  value="grid"
                  label={t('viewGrid')}
                  isLabelHidden
                  icon={<LayoutGridIcon size={14} />}
                />
                <SegmentedControlItem
                  value="list"
                  label={t('viewList')}
                  isLabelHidden
                  icon={<ListIcon size={14} />}
                />
              </SegmentedControl>
            ) : null}
            <Button
              variant="primary"
              size="sm"
              label={t('registerWorkspace')}
              icon={<FolderPlusIcon size={15} />}
              onClick={() => setModalOpen(true)}
            />
          </div>
        </div>

        <Divider />

        {loading ? (
          <div className="py-20 flex items-center justify-center gap-2.5">
            <Spinner size="md" aria-label={t('loading')} />
            <span className="text-[13px] text-[var(--color-text-secondary)]">
              {t('loading')}
            </span>
          </div>
        ) : workspaces.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center text-center gap-4 px-6">
            <div className="inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-lg)] bg-[var(--color-background-surface)] border border-[var(--color-border)] shadow-[var(--shadow-sm)] text-[var(--color-text-secondary)]">
              <LayersIcon size={22} />
            </div>
            <div className="space-y-1.5 max-w-md">
              <h2 className="text-[16px] font-semibold tracking-[-0.01em] leading-snug text-[var(--color-text-primary)]">
                {t('noWorkspacesTitle')}
              </h2>
              <p className="text-[13px] leading-relaxed text-[var(--color-text-secondary)]">
                {t('noWorkspacesDescLine1')}
                <br />
                {t('noWorkspacesDescLine2Prefix')}
                <code className="font-mono text-[12px] whitespace-nowrap px-1 py-0.5 rounded-[var(--radius-sm)] bg-[var(--color-background-muted)] text-[var(--color-text-primary)]">
                  boss artifacts
                </code>
                {' / '}
                <code className="font-mono text-[12px] whitespace-nowrap px-1 py-0.5 rounded-[var(--radius-sm)] bg-[var(--color-background-muted)] text-[var(--color-text-primary)]">
                  boss kanban
                </code>
                {t('noWorkspacesDescLine2Suffix')}
              </p>
            </div>
            <div className="pt-1">
              <Button
                variant="primary"
                size="sm"
                label={t('registerWorkspace')}
                icon={<FolderPlusIcon size={15} />}
                onClick={() => setModalOpen(true)}
              />
            </div>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mt-6">
            {workspaces.map((ws) => (
              <div
                key={ws.id}
                role="button"
                tabIndex={0}
                onClick={() => navigate(workspaceHref(ws.id, 'specs'))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate(workspaceHref(ws.id, 'specs'));
                  }
                }}
                className="group text-left cursor-pointer rounded-[var(--radius-lg)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-2"
              >
                <Card elevation="low" padding={4}>
                  <div className="flex flex-col justify-between gap-4 min-w-0">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <h2 className="text-[15px] font-semibold leading-snug tracking-[-0.01em] text-[var(--color-text-primary)] truncate">
                            {ws.name}
                          </h2>
                          {!ws.exists ? (
                            <Badge
                              variant="warning"
                              label={t('missingPath')}
                              icon={<TriangleAlertIcon size={12} />}
                            />
                          ) : null}
                        </div>
                        <p
                          className="font-mono text-[12px] leading-snug text-[var(--color-text-secondary)] truncate"
                          title={ws.projectDir}
                        >
                          {shortenHomePath(ws.projectDir)}
                        </p>
                      </div>

                      <div className="bw-danger-icon opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                        <IconButton
                          variant="destructive"
                          size="sm"
                          label={t('unregister')}
                          tooltip={t('unregister')}
                          icon={<TrashIcon size={14} />}
                          onClick={(e) => void handleRemove(ws.id, e)}
                        />
                      </div>
                    </div>

                    <div className="pt-3 border-t border-[var(--color-border)] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-4 text-[var(--color-text-secondary)] bw-tabular">
                        <span className="inline-flex items-center gap-1.5 text-[12px] leading-none" title={t('navSpecs')}>
                          <FileTextIcon size={13} />
                          <span>{ws.specCount}</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-[12px] leading-none" title={t('navArtifacts')}>
                          <LayersIcon size={13} />
                          <span>{ws.artifactCount}</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-[12px] leading-none" title={t('navKanban')}>
                          <KanbanIcon size={13} />
                          <span>{ws.kanbanCardCount}</span>
                        </span>
                        {(ws.worktreeCount ?? 0) > 1 ? (
                          <span
                            className="inline-flex items-center gap-1.5 text-[12px] leading-none"
                            title={`${ws.worktreeCount} ${t('worktreesLabel')}`}
                          >
                            <GitBranchIcon size={13} />
                            <span>{ws.worktreeCount}</span>
                          </span>
                        ) : null}
                      </div>
                      <span className="text-[var(--color-icon-secondary)] group-hover:text-[var(--color-icon-primary)] transition-colors">
                        <ArrowUpRightIcon size={14} />
                      </span>
                    </div>
                  </div>
                </Card>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-6 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-background-card)] divide-y divide-[var(--color-border)] overflow-hidden">
            {workspaces.map((ws) => (
              <div
                key={ws.id}
                role="button"
                tabIndex={0}
                onClick={() => navigate(workspaceHref(ws.id, 'specs'))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate(workspaceHref(ws.id, 'specs'));
                  }
                }}
                className="group flex items-center justify-between gap-4 px-4 py-3 cursor-pointer transition-colors hover:bg-[var(--color-overlay-hover)] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[var(--color-accent)]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <FolderIcon size={18} />
                  <div className="min-w-0 flex-1 flex flex-col sm:flex-row sm:items-center sm:gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[14px] font-semibold leading-snug text-[var(--color-text-primary)] truncate">
                        {ws.name}
                      </span>
                      {!ws.exists ? (
                        <Badge
                          variant="warning"
                          label={t('missingPath')}
                          icon={<TriangleAlertIcon size={12} />}
                        />
                      ) : null}
                    </div>
                    <span
                      className="font-mono text-[12px] leading-snug text-[var(--color-text-secondary)] truncate"
                      title={ws.projectDir}
                    >
                      {shortenHomePath(ws.projectDir)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-4 shrink-0">
                  <div className="hidden sm:flex items-center gap-4 text-[var(--color-text-secondary)] bw-tabular">
                    <span className="inline-flex items-center gap-1.5 text-[12px] leading-none" title={t('navSpecs')}>
                      <FileTextIcon size={13} />
                      <span>{ws.specCount}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[12px] leading-none" title={t('navArtifacts')}>
                      <LayersIcon size={13} />
                      <span>{ws.artifactCount}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[12px] leading-none" title={t('navKanban')}>
                      <KanbanIcon size={13} />
                      <span>{ws.kanbanCardCount}</span>
                    </span>
                    {(ws.worktreeCount ?? 0) > 1 ? (
                      <span
                        className="inline-flex items-center gap-1.5 text-[12px] leading-none"
                        title={`${ws.worktreeCount} ${t('worktreesLabel')}`}
                      >
                        <GitBranchIcon size={13} />
                        <span>{ws.worktreeCount}</span>
                      </span>
                    ) : null}
                  </div>

                  <div className="bw-danger-icon opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <IconButton
                      variant="destructive"
                      size="sm"
                      label={t('unregister')}
                      tooltip={t('unregister')}
                      icon={<TrashIcon size={14} />}
                      onClick={(e) => void handleRemove(ws.id, e)}
                    />
                  </div>

                  <span className="text-[var(--color-icon-secondary)] group-hover:text-[var(--color-icon-primary)] transition-colors">
                    <ArrowUpRightIcon size={14} />
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {modalOpen ? (
        <Suspense fallback={null}>
          <WorkspacePickerModal
            open={modalOpen}
            onClose={() => setModalOpen(false)}
            onRegistered={handleRegistered}
          />
        </Suspense>
      ) : null}
    </main>
  );
}
