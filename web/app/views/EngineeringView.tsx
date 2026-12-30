import { useCallback, useEffect, useMemo, useState } from 'react';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TreeList } from '@astryxdesign/core/TreeList';
import type { EngineeringUnitDetail, EngineeringUnitSummary, GitWorktreeItem } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { engineeringHref, kanbanCardHref, navigate, specHref } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import { buildEngineeringTreeItems } from '../components/DocTreeBuilder.tsx';
import { MarkdownDocEditor } from '../components/MarkdownDocEditor.tsx';
import { WorktreeSwitcher } from '../components/WorktreeSwitcher.tsx';
import { EmptyState } from '../components/UiPrimitives.tsx';
import {
  FileTextIcon,
  KanbanIcon,
  SearchIcon,
  WrenchIcon,
} from '../components/Icons.tsx';

export function EngineeringView({
  wid,
  selectedUnit,
  selectedDoc,
  refreshToken,
  worktrees = [],
  onRefreshWorktrees,
}: {
  wid: string;
  selectedUnit?: string;
  selectedDoc?: string;
  refreshToken: number;
  worktrees?: GitWorktreeItem[];
  onRefreshWorktrees?: () => void | Promise<void>;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const rightRailOpen = useAppStore((s) => s.rightRailOpen);

  const [units, setUnits] = useState<EngineeringUnitSummary[]>([]);
  const [detail, setDetail] = useState<EngineeringUnitDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');

  const loadList = useCallback(async () => {
    try {
      const res = await api.listEngineering(wid);
      setUnits(res.units);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setLoading(false);
    }
  }, [wid, pushToast, t]);

  useEffect(() => {
    void loadList();
  }, [loadList, refreshToken]);

  const activeUnit = selectedUnit ?? units[0]?.unit;
  const activeDoc = selectedDoc;

  const loadDetail = useCallback(async () => {
    if (!activeUnit) {
      setDetail(null);
      return;
    }
    try {
      const res = await api.getEngineeringUnit(wid, activeUnit, activeDoc);
      setDetail(res);
    } catch {
      setDetail(null);
    }
  }, [wid, activeUnit, activeDoc]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail, refreshToken]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return units;
    return units.filter(
      (u) =>
        u.unit.toLowerCase().includes(q) ||
        u.title.toLowerCase().includes(q) ||
        u.docs.some(
          (d) =>
            d.relPath.toLowerCase().includes(q) ||
            d.title.toLowerCase().includes(q),
        ),
    );
  }, [units, query]);

  const treeItems = useMemo(
    () =>
      buildEngineeringTreeItems({
        units: filtered,
        activeUnit,
        activeDoc: detail?.unit === activeUnit ? detail?.activeDoc : activeDoc,
        forceExpand: query.trim().length > 0,
        onSelect: (unit, docRel) => navigate(engineeringHref(wid, unit, docRel)),
      }),
    [filtered, activeUnit, activeDoc, detail?.unit, detail?.activeDoc, query, wid],
  );

  const shortStatus = detail?.status && detail.status.length <= 24 ? detail.status : '';
  const longStatus = detail?.status && detail.status.length > 24 ? detail.status : '';

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[var(--color-background-surface)]">
      {/* Collapsible Left Engineering Directory Tree */}
      <aside
        aria-hidden={!leftSidebarOpen}
        className={`bw-sidebar-shell border-r bg-[var(--color-background-surface)] flex flex-col min-h-0 ${
          leftSidebarOpen
            ? 'w-[280px] opacity-100 border-[var(--color-border)]'
            : 'w-0 opacity-0 border-transparent pointer-events-none'
        }`}
      >
        <div
          className={`bw-sidebar-inner w-[280px] flex-1 flex flex-col min-h-0 ${
            leftSidebarOpen ? 'translate-x-0' : '-translate-x-3'
          }`}
        >
          <div className="p-3 border-b border-[var(--color-border)] space-y-2">
            <WorktreeSwitcher
              wid={wid}
              activeTab="engineering"
              worktrees={worktrees}
              onRefresh={onRefreshWorktrees}
              fullWidth
            />
            <TextInput
              type="search"
              size="sm"
              label={t('searchEngineering')}
              isLabelHidden
              hasClear
              value={query}
              onChange={(val) => setQuery(val)}
              placeholder={t('searchEngineering')}
              startIcon={<SearchIcon size={14} />}
              width="100%"
            />
          </div>

          <div className="flex-1 overflow-y-auto bw-scroll px-2 py-2">
            {loading ? (
              <div className="p-6 flex items-center justify-center gap-2">
                <Spinner size="sm" aria-label={t('loading')} />
                <Text type="supporting" size="xsm" color="secondary">
                  {t('loading')}
                </Text>
              </div>
            ) : treeItems.length === 0 ? (
              <div className="p-6 text-center">
                <Text type="supporting" size="xsm" color="secondary">
                  {t('noEngineeringTitle')}
                </Text>
              </div>
            ) : (
              <TreeList
                key={query.trim() ? `q:${query.trim()}` : 'eng-tree'}
                aria-label={t('engineeringTitle')}
                density="compact"
                variant="lineGuides"
                items={treeItems}
              />
            )}
          </div>
        </div>
      </aside>

      {/* Main Engineering Detail & Live Editor */}
      {detail ? (
        <div className="flex-1 flex flex-col lg:flex-row min-w-0 min-h-0 overflow-hidden bg-[var(--color-background-surface)]">
          <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
            <header className="shrink-0 px-5 py-3 border-b border-[var(--color-border)] bg-[var(--color-background-surface)] space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap leading-none">
                <span className="text-[11.5px] font-mono text-[var(--color-text-secondary)]">
                  {detail.unit} / {detail.activeDoc}
                </span>
                {shortStatus ? (
                  <span className="text-[11.5px] text-[var(--color-text-secondary)]">
                    · {shortStatus}
                  </span>
                ) : null}
                <span className="text-[11.5px] text-[var(--color-text-secondary)] bw-tabular">
                  · {detail.updatedAt}
                </span>
              </div>
              <h1 className="text-[16px] font-semibold leading-snug tracking-tight text-[var(--color-text-primary)] truncate">
                {detail.activeDocTitle}
              </h1>
            </header>

            <MarkdownDocEditor
              docKey={`eng:${wid}:${detail.unit}:${detail.activeDoc}`}
              markdown={detail.markdown}
              openLiveDoc={(langTag) =>
                api.openEngineeringDoc(wid, detail.unit, {
                  doc: detail.activeDoc,
                  lang: langTag,
                })
              }
              onReloadSource={async () => {
                const fresh = await api.getEngineeringUnit(wid, detail.unit, detail.activeDoc);
                setDetail(fresh);
                return fresh.markdown;
              }}
              onSaveSource={async (nextMarkdown) => {
                const updated = await api.updateEngineeringDoc(wid, detail.unit, {
                  doc: detail.activeDoc,
                  markdown: nextMarkdown,
                });
                setDetail(updated);
                void loadList();
              }}
            />
          </div>

          {/* Collapsible Right relation rail */}
          <aside
            aria-hidden={!rightRailOpen}
            className={`bw-sidebar-shell border-t lg:border-t-0 lg:border-l bg-[var(--color-background-body)] flex flex-col min-h-0 ${
              rightRailOpen
                ? 'w-full lg:w-[290px] opacity-100 border-[var(--color-border)]'
                : 'w-0 h-0 lg:h-auto lg:w-0 opacity-0 border-transparent pointer-events-none'
            }`}
          >
            <div
              className={`bw-sidebar-inner w-full lg:w-[290px] flex-1 overflow-y-auto bw-scroll p-4 space-y-5 ${
                rightRailOpen ? 'translate-x-0' : 'translate-x-3'
              }`}
            >
              {longStatus ? (
                <section className="space-y-1.5">
                  <div className="flex items-center gap-2 min-h-[24px]">
                    <WrenchIcon size={15} className="text-[var(--color-icon-secondary)]" />
                    <span className="text-[12px] font-semibold leading-none text-[var(--color-text-secondary)]">
                      {t('engineeringStatus')}
                    </span>
                  </div>
                  <p className="text-[12.5px] leading-relaxed text-[var(--color-text-primary)]">
                    {longStatus}
                  </p>
                </section>
              ) : null}

              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2 min-h-[24px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileTextIcon size={15} className="text-[var(--color-icon-secondary)]" />
                    <span className="text-[12px] font-semibold leading-none text-[var(--color-text-secondary)]">
                      {t('linkedSpecs')}
                    </span>
                  </div>
                  <span className="text-[11.5px] leading-none text-[var(--color-text-secondary)] bw-tabular">
                    {detail.relatedSpecs.length}
                  </span>
                </div>
                {detail.relatedSpecs.length === 0 ? (
                  <Text type="supporting" size="xsm" color="secondary">
                    {t('noLinkedSpecs')}
                  </Text>
                ) : (
                  <div className="space-y-1.5">
                    {detail.relatedSpecs.map((specName) => (
                      <button
                        key={specName}
                        type="button"
                        onClick={() => navigate(specHref(wid, specName))}
                        className="bw-kanban-card w-full text-left px-3 py-2"
                      >
                        <div className="font-mono text-[12px] font-medium text-[var(--color-text-primary)] truncate">
                          {specName}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2 min-h-[24px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <KanbanIcon size={15} className="text-[var(--color-icon-secondary)]" />
                    <span className="text-[12px] font-semibold leading-none text-[var(--color-text-secondary)]">
                      {t('linkedKanban')}
                    </span>
                  </div>
                  <span className="text-[11.5px] leading-none text-[var(--color-text-secondary)] bw-tabular">
                    {detail.relatedCards.length}
                  </span>
                </div>
                {detail.relatedCards.length === 0 ? (
                  <Text type="supporting" size="xsm" color="secondary">
                    {t('noLinkedCards')}
                  </Text>
                ) : (
                  <div className="space-y-1.5">
                    {detail.relatedCards.map((cardId) => (
                      <button
                        key={cardId}
                        type="button"
                        onClick={() => navigate(kanbanCardHref(wid, cardId))}
                        className="bw-kanban-card w-full text-left px-3 py-2"
                      >
                        <div className="font-mono text-[12px] font-medium text-[var(--color-text-primary)] truncate">
                          {cardId}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </aside>
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center p-10">
          <EmptyState
            icon={<WrenchIcon size={32} />}
            title={t('noEngineeringTitle')}
            description={t('noEngineeringDesc')}
          />
        </div>
      )}
    </div>
  );
}
