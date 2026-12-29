import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { EngineeringUnitDetail, EngineeringUnitSummary } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { engineeringHref, kanbanCardHref, navigate, specHref } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import { MarkdownDocEditor } from '../components/MarkdownDocEditor.tsx';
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
}: {
  wid: string;
  selectedUnit?: string;
  selectedDoc?: string;
  refreshToken: number;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);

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

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[var(--color-background-surface)]">
      {/* Left Engineering Units & Docs Tree */}
      <aside className="w-[290px] shrink-0 border-r border-[var(--color-border)] bg-[var(--color-background-surface)] flex flex-col min-h-0">
        <div className="p-3.5 border-b border-[var(--color-border)]">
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

        <div className="flex-1 overflow-y-auto bw-scroll py-1.5">
          {loading ? (
            <div className="p-6 flex items-center justify-center gap-2">
              <Spinner size="sm" aria-label={t('loading')} />
              <Text type="supporting" size="xsm" color="secondary">
                {t('loading')}
              </Text>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-6 text-center">
              <Text type="supporting" size="xsm" color="secondary">
                {t('noEngineeringTitle')}
              </Text>
            </div>
          ) : (
            <div className="space-y-1 px-2">
              {filtered.map((u) => {
                const isUnitActive = u.unit === activeUnit;
                return (
                  <div key={u.unit} className="space-y-0.5">
                    <button
                      type="button"
                      data-active={isUnitActive && (!activeDoc || activeDoc === u.docs[0]?.relPath) ? 'true' : 'false'}
                      onClick={() => navigate(engineeringHref(wid, u.unit))}
                      className="bw-list-row w-full text-left rounded-[var(--radius-md)] px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono truncate text-[var(--color-text-secondary)]">
                          {u.unit}
                        </span>
                        <span className="text-[11px] text-[var(--color-text-secondary)] shrink-0">
                          {u.status}
                        </span>
                      </div>
                      <div className="mt-1 truncate text-[13.5px] font-medium text-[var(--color-text-primary)]">
                        {u.title}
                      </div>
                      <div className="flex items-center gap-3 mt-1.5 text-[11px] text-[var(--color-text-secondary)] bw-tabular">
                        <span className="inline-flex items-center gap-1">
                          <FileTextIcon size={12} />
                          {u.docCount}
                        </span>
                        {u.relatedSpecs.length > 0 ? (
                          <span>
                            {u.relatedSpecs.length} spec
                          </span>
                        ) : null}
                        <span className="ml-auto">{u.updatedAt}</span>
                      </div>
                    </button>

                    {/* Expand nested docs when unit has multiple markdown files */}
                    {isUnitActive && u.docs.length > 1 ? (
                      <div className="pl-3 space-y-0.5 border-l border-[var(--color-border)] ml-3 my-1">
                        {u.docs.map((d) => {
                          const docActive = (detail?.activeDoc ?? u.docs[0]?.relPath) === d.relPath;
                          return (
                            <button
                              key={d.relPath}
                              type="button"
                              data-active={docActive ? 'true' : 'false'}
                              onClick={() => navigate(engineeringHref(wid, u.unit, d.relPath))}
                              className="bw-list-row w-full text-left rounded-[var(--radius-sm)] px-2.5 py-1.5"
                            >
                              <div className="text-[12px] font-medium truncate text-[var(--color-text-primary)]">
                                {d.title}
                              </div>
                              <div className="text-[10.5px] font-mono truncate text-[var(--color-text-secondary)]">
                                {d.relPath}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Main Engineering Detail & Live Editor */}
      {detail ? (
        <div className="flex-1 flex flex-col lg:flex-row min-w-0 min-h-0 overflow-hidden bg-[var(--color-background-surface)]">
          <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
            <header className="shrink-0 px-5 py-3 border-b border-[var(--color-border)] bg-[var(--color-background-surface)]">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11.5px] font-mono text-[var(--color-text-secondary)]">
                  {detail.unit} / {detail.activeDoc}
                </span>
                <Badge variant="neutral" label={detail.status} />
                <span className="text-[11.5px] text-[var(--color-text-secondary)] bw-tabular">
                  · {detail.updatedAt}
                </span>
              </div>
              <h1 className="mt-1 text-[16px] font-semibold tracking-tight text-[var(--color-text-primary)] truncate">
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

          {/* Right relation rail */}
          <aside className="w-full lg:w-[290px] shrink-0 border-t lg:border-t-0 lg:border-l border-[var(--color-border)] bg-[var(--color-background-body)] overflow-y-auto bw-scroll p-4 space-y-5">
            {detail.docs.length > 1 ? (
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <FileTextIcon size={14} className="text-[var(--color-icon-secondary)]" />
                    <Text size="xsm" weight="semibold" color="secondary">
                      {t('unitDocs')}
                    </Text>
                  </div>
                  <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                    {detail.docs.length}
                  </Text>
                </div>
                <div className="space-y-1">
                  {detail.docs.map((d) => {
                    const active = d.relPath === detail.activeDoc;
                    return (
                      <button
                        key={d.relPath}
                        type="button"
                        data-active={active ? 'true' : 'false'}
                        onClick={() => navigate(engineeringHref(wid, detail.unit, d.relPath))}
                        className="bw-list-row w-full text-left rounded-[var(--radius-md)] px-2.5 py-2 space-y-0.5"
                      >
                        <div className="text-[12.5px] font-medium truncate text-[var(--color-text-primary)]">
                          {d.title}
                        </div>
                        <div className="text-[11px] font-mono truncate text-[var(--color-text-secondary)]">
                          {d.relPath}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}

            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <FileTextIcon size={14} className="text-[var(--color-icon-secondary)]" />
                  <Text size="xsm" weight="semibold" color="secondary">
                    {t('linkedSpecs')}
                  </Text>
                </div>
                <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                  {detail.relatedSpecs.length}
                </Text>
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
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <KanbanIcon size={14} className="text-[var(--color-icon-secondary)]" />
                  <Text size="xsm" weight="semibold" color="secondary">
                    {t('linkedKanban')}
                  </Text>
                </div>
                <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                  {detail.relatedCards.length}
                </Text>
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
