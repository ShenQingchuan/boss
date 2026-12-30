import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu';
import type { GitWorktreeItem } from '../../shared/types.ts';
import { navigate, workspaceHref } from '../lib/router.ts';
import { useT } from '../store/useAppStore.ts';
import {
  CheckIcon,
  ChevronDownIcon,
  GitBranchIcon,
  RotateCwIcon,
} from './Icons.tsx';

function shortenHomePath(dir: string): string {
  return dir.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');
}

export function WorktreeSwitcher({
  wid,
  activeTab,
  worktrees,
  onRefresh,
  fullWidth = false,
}: {
  wid: string;
  activeTab: 'specs' | 'engineering' | 'artifacts' | 'kanban';
  worktrees: GitWorktreeItem[];
  onRefresh?: () => void | Promise<void>;
  fullWidth?: boolean;
}) {
  const t = useT();
  if (worktrees.length <= 1) return null;

  const activeWorktree = worktrees.find((wt) => wt.id === wid) ?? worktrees[0]!;

  return (
    <DropdownMenu
      menuWidth={fullWidth ? 290 : 300}
      renderTrigger={(triggerProps) => (
        <button
          type="button"
          {...triggerProps}
          title={`${activeWorktree.branch} · ${shortenHomePath(activeWorktree.path)}`}
          className={`inline-flex items-center justify-between gap-2 h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background-card)] text-[var(--color-text-primary)] transition-colors hover:bg-[var(--color-overlay-hover)] aria-expanded:bg-[var(--color-overlay-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] ${
            fullWidth ? 'w-full' : 'max-w-[240px]'
          }`}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <GitBranchIcon size={14} />
            <span className="truncate font-mono text-[12px] leading-none">
              {activeWorktree.branch}
            </span>
          </span>
          <span className="inline-flex items-center gap-1 shrink-0 text-[var(--color-text-secondary)]">
            <span className="text-[11px] bw-tabular leading-none">
              {worktrees.length}
            </span>
            <ChevronDownIcon size={13} />
          </span>
        </button>
      )}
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
      {onRefresh ? (
        <>
          <DropdownMenuDivider />
          <DropdownMenuItem
            icon={<RotateCwIcon size={13} />}
            label={
              <span className="text-[12.5px] leading-snug">
                {t('refreshWorktrees')}
              </span>
            }
            onClick={() => void onRefresh()}
          />
        </>
      ) : null}
    </DropdownMenu>
  );
}
