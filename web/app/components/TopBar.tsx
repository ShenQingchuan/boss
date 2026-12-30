import { Button } from '@astryxdesign/core/Button';
import { ContextMenu } from '@astryxdesign/core/ContextMenu';
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu';
import { IconButton } from '@astryxdesign/core/IconButton';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { Text } from '@astryxdesign/core/Text';
import { TopNav } from '@astryxdesign/core/TopNav';
import type { GitWorktreeItem, WorkspaceSummary } from '../../shared/types.ts';
import { navigate, workspaceHref, type RouteMatch } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import {
  CheckIcon,
  FileTextIcon,
  FolderOpenIcon,
  GitBranchIcon,
  HomeIcon,
  KanbanIcon,
  LanguagesIcon,
  LayersIcon,
  MoonIcon,
  RotateCwIcon,
  SunIcon,
  WrenchIcon,
} from './Icons.tsx';

function getParentFolderName(dir: string): string {
  const parts = dir.replace(/\/+$/, '').split('/').filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : dir;
}

function shortenHomePath(dir: string): string {
  return dir.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');
}

function formatBranchLabel(branch: string, maxLen = 28): string {
  if (branch.length <= maxLen) return branch;
  return `${branch.slice(0, maxLen - 1)}…`;
}

export function TopBar({
  route,
  workspaces,
  activeWorkspace,
  worktrees = [],
  onRefreshWorktrees,
}: {
  route: RouteMatch;
  workspaces: WorkspaceSummary[];
  activeWorkspace?: WorkspaceSummary;
  worktrees?: GitWorktreeItem[];
  onRefreshWorktrees?: () => void | Promise<void>;
}) {
  const t = useT();
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const lang = useAppStore((s) => s.lang);
  const toggleLang = useAppStore((s) => s.toggleLang);
  const sseStatus = useAppStore((s) => s.sseStatus);

  const nameCounts = new Map<string, number>();
  for (const ws of workspaces) {
    nameCounts.set(ws.name, (nameCounts.get(ws.name) ?? 0) + 1);
  }

  const activeTab =
    route.view === 'specs'
      ? 'specs'
      : route.view === 'engineering'
        ? 'engineering'
        : route.view === 'kanban'
          ? 'kanban'
          : route.view === 'artifacts' || route.view === 'artifact-host'
            ? 'artifacts'
            : 'specs';

  const wid = route.view === 'home' ? undefined : route.wid;
  const activeParentId = activeWorkspace?.id ?? wid;
  const activeWorktree = wid
    ? worktrees.find((wt) => wt.id === wid) ?? worktrees[0]
    : undefined;
  const showWorktreeSwitcher = Boolean(wid && worktrees.length > 1 && activeWorktree);
  const sseVariant =
    sseStatus === 'connected'
      ? 'success'
      : sseStatus === 'reconnecting'
        ? 'warning'
        : 'neutral';
  const sseTitle =
    sseStatus === 'connected'
      ? t('liveConnected')
      : sseStatus === 'reconnecting'
        ? t('liveReconnecting')
        : t('liveOffline');

  return (
    <TopNav
      label="Boss Web navigation"
      heading={
        <ContextMenu
          triggerAs="span"
          menuWidth={180}
          size="sm"
          label="Boss menu"
          items={[
            {
              label: t('reloadPage'),
              icon: <RotateCwIcon size={14} />,
              onClick: () => window.location.reload(),
            },
            {
              label: t('allWorkspaces'),
              icon: <HomeIcon size={14} />,
              onClick: () => navigate('/'),
            },
          ]}
        >
          <button
            type="button"
            onClick={() => navigate('/')}
            title={t('allWorkspaces')}
            className="inline-flex items-center gap-2 rounded-[var(--radius-md)] px-2 py-1 text-[var(--color-text-primary)] transition-colors hover:bg-[var(--color-overlay-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] shrink-0"
          >
            <img
              src="/logo-64.png"
              alt="Boss"
              width={24}
              height={24}
              className="h-6 w-6 object-contain shrink-0 block"
            />
            <span className="text-[14px] font-semibold tracking-tight leading-none">
              Boss
            </span>
          </button>
        </ContextMenu>
      }
      startContent={
        wid ? (
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[var(--color-border-emphasized)] select-none">/</span>
            <DropdownMenu
              menuWidth={220}
              button={{
                variant: 'ghost',
                size: 'sm',
                label: activeWorkspace?.name ?? wid,
                icon: <FolderOpenIcon size={15} />,
              }}
            >
              {workspaces.map((ws) => {
                const isDuplicate = (nameCounts.get(ws.name) ?? 0) > 1;
                return (
                  <DropdownMenuItem
                    key={ws.id}
                    label={
                      <span
                        title={ws.projectDir}
                        className="block truncate text-[13.5px] leading-snug"
                      >
                        {ws.name}
                      </span>
                    }
                    description={
                      isDuplicate ? (
                        <span className="text-[12px] leading-tight">
                          {getParentFolderName(ws.projectDir)}
                        </span>
                      ) : undefined
                    }
                    endContent={ws.id === activeParentId ? <CheckIcon size={14} /> : undefined}
                    onClick={() => navigate(workspaceHref(ws.id, activeTab))}
                  />
                );
              })}
              {workspaces.length > 0 ? <DropdownMenuDivider /> : null}
              <DropdownMenuItem
                label={
                  <span className="text-[13.5px] leading-snug">
                    {t('allWorkspaces')}
                  </span>
                }
                onClick={() => navigate('/')}
              />
            </DropdownMenu>
            {showWorktreeSwitcher && activeWorktree ? (
              <DropdownMenu
                menuWidth={300}
                button={{
                  variant: 'secondary',
                  size: 'sm',
                  label: formatBranchLabel(activeWorktree.branch),
                  tooltip: `${activeWorktree.branch} · ${shortenHomePath(activeWorktree.path)}`,
                  icon: <GitBranchIcon size={14} />,
                }}
              >
                {worktrees.map((wt) => (
                  <DropdownMenuItem
                    key={wt.id}
                    label={
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span
                          title={wt.branch}
                          className="truncate font-mono text-[12.5px] leading-snug"
                        >
                          {wt.branch}
                        </span>
                        {wt.isMain ? (
                          <span className="shrink-0 rounded-[var(--radius-sm)] bg-[var(--color-background-muted)] px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-[var(--color-text-secondary)]">
                            {t('mainWorktree')}
                          </span>
                        ) : wt.detached ? (
                          <span className="shrink-0 rounded-[var(--radius-sm)] bg-[var(--color-background-muted)] px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-[var(--color-text-secondary)]">
                            {t('detachedHead')}
                          </span>
                        ) : null}
                      </span>
                    }
                    description={
                      <span
                        title={wt.path}
                        className="block truncate font-mono text-[11px] leading-tight"
                      >
                        {shortenHomePath(wt.path)}
                      </span>
                    }
                    endContent={wt.id === wid ? <CheckIcon size={14} /> : undefined}
                    onClick={() => {
                      if (wt.id !== wid) {
                        navigate(workspaceHref(wt.id, activeTab));
                      }
                    }}
                  />
                ))}
                {onRefreshWorktrees ? (
                  <>
                    <DropdownMenuDivider />
                    <DropdownMenuItem
                      icon={<RotateCwIcon size={13} />}
                      label={
                        <span className="text-[12.5px] leading-snug">
                          {t('refreshWorktrees')}
                        </span>
                      }
                      onClick={() => void onRefreshWorktrees()}
                    />
                  </>
                ) : null}
              </DropdownMenu>
            ) : null}
          </div>
        ) : undefined
      }
      centerContent={
        wid ? (
          <TabList
            size="sm"
            value={activeTab}
            onChange={(next) =>
              navigate(workspaceHref(wid, next as 'specs' | 'engineering' | 'artifacts' | 'kanban'))
            }
          >
            <Tab
              value="specs"
              label={t('navSpecs')}
              icon={<FileTextIcon size={15} />}
            />
            <Tab
              value="engineering"
              label={t('navEngineering')}
              icon={<WrenchIcon size={15} />}
            />
            <Tab
              value="artifacts"
              label={t('navArtifacts')}
              icon={<LayersIcon size={15} />}
            />
            <Tab
              value="kanban"
              label={t('navKanban')}
              icon={<KanbanIcon size={15} />}
            />
          </TabList>
        ) : undefined
      }
      endContent={
        <div className="flex items-center gap-1.5 shrink-0">
          {wid ? (
            <span
              className="hidden md:inline-flex items-center gap-1.5 px-2 py-1"
              title={sseTitle}
            >
              <StatusDot
                variant={sseVariant}
                isPulsing={sseStatus === 'reconnecting'}
                label={sseTitle}
              />
              <Text type="supporting" size="xsm" color="secondary">
                {sseStatus === 'connected'
                  ? 'Live'
                  : sseStatus === 'reconnecting'
                    ? 'Sync'
                    : 'Idle'}
              </Text>
            </span>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            label={lang === 'zh' ? 'EN' : '中文'}
            tooltip={t('toggleLang')}
            icon={<LanguagesIcon size={15} />}
            onClick={toggleLang}
          />
          <IconButton
            variant="ghost"
            size="sm"
            label={t('toggleTheme')}
            tooltip={t('toggleTheme')}
            icon={theme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
            onClick={toggleTheme}
          />
        </div>
      }
    />
  );
}
