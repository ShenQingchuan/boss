import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Heading, Text } from '@astryxdesign/core/Text';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Token } from '@astryxdesign/core/Token';
import {
  KANBAN_LANE_IDS,
  type GitWorktreeItem,
  type KanbanHistoryResponse,
  type KanbanLaneId,
  type KanbanStateResponse,
  type SpecListItem,
} from '../../shared/types.ts';
import { api, ApiError } from '../lib/api.ts';
import { kanbanCardHref, navigate, workspaceHref } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import { EmptyState, PriorityBadge } from '../components/UiPrimitives.tsx';
import {
  ArchiveIcon,
  ChevronRightIcon,
  GitBranchIcon,
  KanbanIcon,
  PlusIcon,
  TriangleAlertIcon,
} from '../components/Icons.tsx';
import { KanbanCardDrawer } from './KanbanCardDrawer.tsx';
import { CreateCardModal, KanbanHistoryDrawer } from './KanbanModals.tsx';
import { WorktreeSwitcher } from '../components/WorktreeSwitcher.tsx';

export function KanbanView({
  wid,
  selectedCardId,
  refreshToken,
  worktrees = [],
  onRefreshWorktrees,
}: {
  wid: string;
  selectedCardId?: string;
  refreshToken: number;
  worktrees?: GitWorktreeItem[];
  onRefreshWorktrees?: () => void | Promise<void>;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);

  const [state, setState] = useState<KanbanStateResponse | null>(null);
  const [specs, setSpecs] = useState<SpecListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [dragCardId, setDragCardId] = useState<string | null>(null);
  const [dropLane, setDropLane] = useState<KanbanLaneId | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createLane, setCreateLane] = useState<KanbanLaneId>('todo');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<KanbanHistoryResponse | null>(null);

  const load = useCallback(async () => {
    try {
      const [kRes, sRes] = await Promise.all([api.getKanban(wid), api.listSpecs(wid)]);
      setState(kRes);
      setSpecs(sRes.specs);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setLoading(false);
    }
  }, [wid, pushToast, t]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const openHistory = async () => {
    setHistoryOpen(true);
    try {
      const res = await api.getHistory(wid);
      setHistory(res);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    }
  };

  const handleInit = async () => {
    try {
      const res = await api.initKanban(wid, { mode: 'serial', wipLimit: 1 });
      setState(res);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    }
  };

  const moveCard = async (cardId: string, lane: KanbanLaneId, force = false) => {
    try {
      await api.updateCard(wid, cardId, { lane, ...(force ? { force: true } : {}) });
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && !force) {
        if (window.confirm(`${t('wipExceeded')}\n\n${err.message}\n\n${t('forceMove')}?`)) {
          await moveCard(cardId, lane, true);
        }
      } else {
        pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
      }
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2.5">
        <Spinner size="md" aria-label={t('loading')} />
        <Text type="supporting" color="secondary">
          {t('loading')}
        </Text>
      </div>
    );
  }

  if (!state?.initialized) {
    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[var(--color-background-body)]">
        {worktrees.length > 1 ? (
          <div className="shrink-0 px-5 py-3 border-b border-[var(--color-border)] bg-[var(--color-background-surface)] flex items-center gap-3">
            <Heading level={1}>{t('kanbanTitle')}</Heading>
            <WorktreeSwitcher
              wid={wid}
              activeTab="kanban"
              worktrees={worktrees}
              onRefresh={onRefreshWorktrees}
            />
          </div>
        ) : null}
        <EmptyState
          icon={<KanbanIcon size={24} />}
          title={t('kanbanNotInitTitle')}
          description={t('kanbanNotInitDesc')}
          action={
            <Button
              variant="primary"
              label={t('initKanban')}
              onClick={() => void handleInit()}
            />
          }
        />
      </div>
    );
  }

  const inProgressCount = state.cards.filter((c) => c.lane === 'in_progress').length;
  const wipOver = inProgressCount > state.board.wipLimit;
  const selectedCard = selectedCardId
    ? state.cards.find((c) => c.id === selectedCardId) ?? null
    : null;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[var(--color-background-body)]">
      {/* Calm board header */}
      <div className="shrink-0 px-5 py-3 border-b border-[var(--color-border)] bg-[var(--color-background-surface)] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 flex-wrap">
          <Heading level={1}>
            {state.board.projectName || t('kanbanTitle')}
          </Heading>
          <WorktreeSwitcher
            wid={wid}
            activeTab="kanban"
            worktrees={worktrees}
            onRefresh={onRefreshWorktrees}
          />
          <Badge
            variant="neutral"
            label={state.board.mode === 'parallel' ? t('modeParallel') : t('modeSerial')}
          />
          <Badge
            variant={wipOver ? 'error' : 'neutral'}
            label={`WIP ${inProgressCount}/${state.board.wipLimit}`}
          />
          {state.validationErrors.length > 0 ? (
            <Badge
              variant="error"
              icon={<TriangleAlertIcon size={12} />}
              label={`${state.validationErrors.length} ${t('validationErrors')}`}
            />
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={<ArchiveIcon size={14} />}
            label={`${t('historyArchive')} (${state.historyCount})`}
            onClick={() => void openHistory()}
          />
          <Button
            variant="primary"
            size="sm"
            icon={<PlusIcon size={14} />}
            label={t('newCard')}
            onClick={() => {
              setCreateLane('todo');
              setCreateOpen(true);
            }}
          />
        </div>
      </div>

      {/* 4-column board */}
      <div className="flex-1 overflow-x-auto overflow-y-hidden bw-scroll p-5">
        <div className="grid grid-cols-4 gap-4 h-full min-w-[980px]">
          {KANBAN_LANE_IDS.map((laneId, laneIdx) => {
            const cards = state.cards
              .filter((c) => c.lane === laneId)
              .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999) || a.id.localeCompare(b.id));
            const isOver = dropLane === laneId;
            const isWipLane = laneId === 'in_progress';
            const nextLane = KANBAN_LANE_IDS[laneIdx + 1];

            return (
              <section
                key={laneId}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDropLane(laneId);
                }}
                onDragLeave={() => setDropLane((prev) => (prev === laneId ? null : prev))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropLane(null);
                  const dropped = e.dataTransfer.getData('text/plain') || dragCardId;
                  setDragCardId(null);
                  if (dropped) void moveCard(dropped, laneId);
                }}
                className={`flex flex-col min-h-0 rounded-[var(--radius-lg)] p-2.5 transition-colors border ${
                  isOver
                    ? 'border-[var(--color-accent)] bg-[var(--color-accent-muted)]'
                    : 'border-transparent bg-[var(--color-background-muted)]'
                }`}
              >
                <div className="px-1.5 pb-2.5 flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <Heading level={2}>
                      <span className="truncate">{t(`lane_${laneId}` as const)}</span>
                    </Heading>
                    <span
                      className={`text-[11px] font-mono bw-tabular px-1.5 py-0.5 rounded-[var(--radius-sm)] ${
                        isWipLane && cards.length > state.board.wipLimit
                          ? 'bg-[var(--color-error-muted)] text-[var(--color-on-error-muted)]'
                          : 'text-[var(--color-text-secondary)]'
                      }`}
                    >
                      {cards.length}
                      {isWipLane ? `/${state.board.wipLimit}` : ''}
                    </span>
                  </div>
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label={t('newCard')}
                    tooltip={t('newCard')}
                    icon={<PlusIcon size={14} />}
                    onClick={() => {
                      setCreateLane(laneId);
                      setCreateOpen(true);
                    }}
                  />
                </div>

                <div className="flex-1 overflow-y-auto bw-scroll space-y-2.5 px-0.5 pb-1">
                  {cards.length === 0 ? (
                    <div className="py-10 text-center rounded-[var(--radius-md)] border border-dashed border-[var(--color-border-emphasized)]">
                      <Text type="supporting" size="xsm" color="secondary">
                        {t('noCardsInLane')}
                      </Text>
                    </div>
                  ) : (
                    cards.map((card) => {
                      const hasIssues = card.validationIssues.length > 0 || !card.specExists;
                      const specLabel =
                        card.specMeta?.name ??
                        card.spec.replace('.agents/specs/', '').replace('/README.md', '');
                      return (
                        <article
                          key={card.id}
                          draggable
                          tabIndex={0}
                          onDragStart={(e) => {
                            setDragCardId(card.id);
                            e.dataTransfer.setData('text/plain', card.id);
                          }}
                          onDragEnd={() => {
                            setDragCardId(null);
                            setDropLane(null);
                          }}
                          onClick={() => navigate(kanbanCardHref(wid, card.id))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              navigate(kanbanCardHref(wid, card.id));
                            }
                          }}
                          className="bw-kanban-card p-3.5 cursor-pointer space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] text-[var(--color-text-secondary)]">
                              {card.id}
                            </span>
                            <div className="flex items-center gap-1">
                              {hasIssues ? (
                                <Badge
                                  variant="error"
                                  icon={<TriangleAlertIcon size={11} />}
                                  label={t('specErrorBadge')}
                                />
                              ) : null}
                              <PriorityBadge priority={card.priority} />
                            </div>
                          </div>

                          <div className="text-[13.5px] font-medium leading-snug text-[var(--color-text-primary)]">
                            {card.title}
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span
                              className="text-[11px] font-mono truncate text-[var(--color-text-secondary)]"
                              title={card.spec}
                            >
                              {specLabel}
                            </span>
                            {nextLane ? (
                              <IconButton
                                variant="ghost"
                                size="sm"
                                label={`${t('moveTo')} ${t(`lane_${nextLane}` as const)}`}
                                tooltip={`${t('moveTo')} ${t(`lane_${nextLane}` as const)}`}
                                icon={<ChevronRightIcon size={14} />}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void moveCard(card.id, nextLane);
                                }}
                              />
                            ) : null}
                          </div>

                          {card.worktree ? (
                            <Token
                              size="sm"
                              color="blue"
                              icon={<GitBranchIcon size={11} />}
                              label={card.worktree}
                            />
                          ) : null}
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      <KanbanCardDrawer
        wid={wid}
        card={selectedCard}
        specs={specs}
        boardMode={state.board.mode}
        onClose={() => navigate(workspaceHref(wid, 'kanban'))}
        onMutated={load}
      />

      <CreateCardModal
        open={createOpen}
        wid={wid}
        specs={specs}
        defaultLane={createLane}
        onClose={() => setCreateOpen(false)}
        onCreated={load}
      />

      <KanbanHistoryDrawer
        open={historyOpen}
        history={history}
        onClose={() => setHistoryOpen(false)}
      />
    </div>
  );
}
