import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  ARTIFACT_TYPES,
  SPEC_STATUSES,
  type ArtifactType,
  type SpecDetail,
  type SpecListItem,
  type SpecStatus,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { artifactHref, navigate, specHref } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import { AppDialog, EmptyState, SpecStatusBadge } from '../components/UiPrimitives.tsx';
import {
  FileTextIcon,
  KanbanIcon,
  LayersIcon,
  SearchIcon,
} from '../components/Icons.tsx';
import { SpecDetailPane } from './SpecDetailPane.tsx';

export function SpecsView({
  wid,
  selectedSpecName,
  selectedDoc,
  refreshToken,
}: {
  wid: string;
  selectedSpecName?: string;
  selectedDoc?: string;
  refreshToken: number;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);

  const [specs, setSpecs] = useState<SpecListItem[]>([]);
  const [detail, setDetail] = useState<SpecDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<SpecStatus | 'all'>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [query, setQuery] = useState('');

  // Quick "+ New Spec Artifact" modal
  const [artModalSpec, setArtModalSpec] = useState<string | null>(null);
  const [artType, setArtType] = useState<ArtifactType>('design');
  const [artSlug, setArtSlug] = useState('');
  const [artTitle, setArtTitle] = useState('');
  const [creatingArt, setCreatingArt] = useState(false);

  const loadList = useCallback(async () => {
    try {
      const res = await api.listSpecs(wid);
      setSpecs(res.specs);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setLoading(false);
    }
  }, [wid, pushToast, t]);

  useEffect(() => {
    void loadList();
  }, [loadList, refreshToken]);

  const activeName = selectedSpecName ?? specs[0]?.name;

  const activeDoc = selectedDoc || 'README.md';

  const loadDetail = useCallback(async () => {
    if (!activeName) {
      setDetail(null);
      return;
    }
    try {
      const res = await api.getSpec(wid, activeName, activeDoc);
      setDetail(res.spec);
    } catch {
      setDetail(null);
    }
  }, [wid, activeName, activeDoc]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail, refreshToken]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const s of specs) for (const tag of s.frontmatter.tags) set.add(tag);
    return Array.from(set).sort();
  }, [specs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return specs.filter((s) => {
      if (statusFilter !== 'all' && s.frontmatter.status !== statusFilter) return false;
      if (tagFilter !== 'all' && !s.frontmatter.tags.includes(tagFilter)) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.frontmatter.title.toLowerCase().includes(q) ||
        s.frontmatter.tags.some((tg) => tg.toLowerCase().includes(q))
      );
    });
  }, [specs, statusFilter, tagFilter, query]);

  const handleCreateSpecArtifact = async () => {
    if (!artModalSpec || !artSlug.trim() || creatingArt) return;
    setCreatingArt(true);
    try {
      const res = await api.createArtifact(wid, {
        scope: 'spec',
        specName: artModalSpec,
        slug: artSlug.trim().toLowerCase(),
        type: artType,
        title: artTitle.trim() || artSlug.trim(),
      });
      setArtModalSpec(null);
      setArtSlug('');
      setArtTitle('');
      navigate(artifactHref(wid, 'spec', res.artifact.slug, artModalSpec));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setCreatingArt(false);
    }
  };

  const statusOptions = [
    { value: 'all', label: t('allStatuses') },
    ...SPEC_STATUSES.map((st) => ({ value: st, label: t(`status_${st}` as const) })),
  ];

  const tagOptions = [
    { value: 'all', label: t('allTags') },
    ...allTags.map((tag) => ({ value: tag, label: `#${tag}` })),
  ];

  const artifactTypeOptions = ARTIFACT_TYPES.map((tp) => ({
    value: tp,
    label: `${t(`type_${tp}` as const)} (${tp})`,
  }));

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[var(--color-background-surface)]">
      {/* Collapsible Left Spec List */}
      <aside
        aria-hidden={!leftSidebarOpen}
        className={`bw-sidebar-shell border-r bg-[var(--color-background-surface)] flex flex-col min-h-0 ${
          leftSidebarOpen
            ? 'w-[290px] opacity-100 border-[var(--color-border)]'
            : 'w-0 opacity-0 border-transparent pointer-events-none'
        }`}
      >
        <div
          className={`bw-sidebar-inner w-[290px] flex-1 flex flex-col min-h-0 ${
            leftSidebarOpen ? 'translate-x-0' : '-translate-x-3'
          }`}
        >
        <div className="p-3.5 border-b border-[var(--color-border)] space-y-2.5">
          <TextInput
            type="search"
            size="sm"
            label={t('searchSpecs')}
            isLabelHidden
            hasClear
            value={query}
            onChange={(val) => setQuery(val)}
            placeholder={t('searchSpecs')}
            startIcon={<SearchIcon size={14} />}
            width="100%"
          />

          <div className="grid grid-cols-2 gap-2">
            <Selector
              size="sm"
              label={t('allStatuses')}
              isLabelHidden
              value={statusFilter}
              onChange={(v) => setStatusFilter((v ?? 'all') as SpecStatus | 'all')}
              options={statusOptions}
              width="100%"
            />
            <Selector
              size="sm"
              label={t('allTags')}
              isLabelHidden
              value={tagFilter}
              onChange={(v) => setTagFilter(v ?? 'all')}
              options={tagOptions}
              isDisabled={allTags.length === 0}
              width="100%"
            />
          </div>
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
                {t('noSpecsTitle')}
              </Text>
            </div>
          ) : (
            <div className="space-y-0.5 px-2">
              {filtered.map((s) => {
                const active = s.name === activeName;
                return (
                  <button
                    key={s.name}
                    type="button"
                    data-active={active ? 'true' : 'false'}
                    onClick={() => navigate(specHref(wid, s.name))}
                    className="bw-list-row w-full text-left rounded-[var(--radius-md)] px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono leading-none truncate text-[var(--color-text-secondary)]">
                        {s.name}
                      </span>
                      <SpecStatusBadge status={s.frontmatter.status} quiet />
                    </div>
                    <div className="mt-1.5 truncate text-[13.5px] font-medium leading-snug text-[var(--color-text-primary)]">
                      {s.frontmatter.title}
                    </div>
                    <div className="flex items-center gap-3 mt-1.5 text-[11px] leading-none text-[var(--color-text-secondary)] bw-tabular">
                      <span className="inline-flex items-center gap-1">
                        <LayersIcon size={12} />
                        <span>{s.specArtifacts}</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <KanbanIcon size={12} />
                        <span>{s.kanbanCards}</span>
                      </span>
                      <span className="ml-auto">{s.frontmatter.updated}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        </div>
      </aside>

      {/* Main Detail Area */}
      {detail ? (
        <SpecDetailPane
          wid={wid}
          spec={detail}
          onSaved={(next) => {
            setDetail(next);
            void loadList();
          }}
          onSelectDoc={(docRel) => navigate(specHref(wid, detail.name, docRel))}
          onNewSpecArtifact={(specName) => {
            setArtModalSpec(specName);
            setArtSlug('');
            setArtTitle('');
          }}
        />
      ) : (
        <EmptyState
          icon={<FileTextIcon size={24} />}
          title={t('noSpecsTitle')}
          description={t('noSpecsDesc')}
        />
      )}

      <AppDialog
        open={artModalSpec !== null}
        title={t('newSpecArtifact')}
        onClose={() => setArtModalSpec(null)}
      >
        <div className="space-y-4">
          <Selector
            label={t('artifactType')}
            value={artType}
            onChange={(v) => {
              if (v) setArtType(v as ArtifactType);
            }}
            options={artifactTypeOptions}
            width="100%"
          />
          <div>
            <TextInput
              label={t('artifactSlug')}
              value={artSlug}
              onChange={(v) => setArtSlug(v)}
              placeholder="checkout-wireframe"
              hasAutoFocus
              width="100%"
            />
            {artModalSpec ? (
              <div className="text-[11.5px] text-[var(--color-text-secondary)] font-mono mt-1.5 break-all">
                {`.agents/specs/${artModalSpec}/artifacts/${artSlug || '<folder>'}/`}
              </div>
            ) : null}
          </div>
          <TextInput
            label={t('artifactTitleOptional')}
            value={artTitle}
            onChange={(v) => setArtTitle(v)}
            width="100%"
            onEnter={() => void handleCreateSpecArtifact()}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              label={t('cancel')}
              onClick={() => setArtModalSpec(null)}
            />
            <Button
              variant="primary"
              label={t('createArtifact')}
              isDisabled={!artSlug.trim()}
              isLoading={creatingArt}
              onClick={() => void handleCreateSpecArtifact()}
            />
          </div>
        </div>
      </AppDialog>
    </div>
  );
}
