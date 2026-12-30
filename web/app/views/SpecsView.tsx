import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TreeList } from '@astryxdesign/core/TreeList';
import {
  ARTIFACT_TYPES,
  SPEC_STATUSES,
  type ArtifactType,
  type GitWorktreeItem,
  type SpecDetail,
  type SpecListItem,
  type SpecStatus,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { artifactHref, navigate, specHref } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import { buildSpecsTreeItems } from '../components/DocTreeBuilder.tsx';
import { AppDialog, EmptyState } from '../components/UiPrimitives.tsx';
import { FileTextIcon, SearchIcon } from '../components/Icons.tsx';
import { SpecDetailPane } from './SpecDetailPane.tsx';
import { WorktreeSwitcher } from '../components/WorktreeSwitcher.tsx';

export function SpecsView({
  wid,
  selectedSpecName,
  selectedDoc,
  refreshToken,
  worktrees = [],
  onRefreshWorktrees,
}: {
  wid: string;
  selectedSpecName?: string;
  selectedDoc?: string;
  refreshToken: number;
  worktrees?: GitWorktreeItem[];
  onRefreshWorktrees?: () => void | Promise<void>;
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
        s.frontmatter.tags.some((tg) => tg.toLowerCase().includes(q)) ||
        s.docs.some((d) => d.relPath.toLowerCase().includes(q) || d.title.toLowerCase().includes(q)) ||
        s.artifacts.some((a) => a.title.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q))
      );
    });
  }, [specs, statusFilter, tagFilter, query]);

  const treeItems = useMemo(
    () =>
      buildSpecsTreeItems({
        specs: filtered,
        activeSpec: activeName,
        activeDoc,
        forceExpand: query.trim().length > 0,
        onSelectSpec: (specName, docRel) => navigate(specHref(wid, specName, docRel)),
        onSelectArtifact: (specName, slug) => navigate(artifactHref(wid, 'spec', slug, specName)),
      }),
    [filtered, activeName, activeDoc, query, wid],
  );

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
      {/* Collapsible Left Specs Directory Tree */}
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
              activeTab="specs"
              worktrees={worktrees}
              onRefresh={onRefreshWorktrees}
              fullWidth
            />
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

            <div className="grid grid-cols-2 gap-1.5">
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
                  {t('noSpecsTitle')}
                </Text>
              </div>
            ) : (
              <TreeList
                key={query.trim() ? `q:${query.trim()}` : 'specs-tree'}
                aria-label={t('specsTitle')}
                density="compact"
                variant="lineGuides"
                items={treeItems}
              />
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
            setArtType('design');
          }}
        />
      ) : (
        <div className="flex-1 flex items-center justify-center p-10">
          <EmptyState
            icon={<FileTextIcon size={32} />}
            title={t('noSpecsTitle')}
            description={t('noSpecsDesc')}
          />
        </div>
      )}

      {/* Quick create Spec Artifact modal */}
      <AppDialog
        open={Boolean(artModalSpec)}
        onClose={() => setArtModalSpec(null)}
        title={t('newSpecArtifact')}
        subtitle={artModalSpec ? `.agents/specs/${artModalSpec}/artifacts/` : undefined}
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
          <TextInput
            label={t('artifactSlug')}
            value={artSlug}
            onChange={(v) => setArtSlug(v)}
            placeholder="checkout-flow"
            width="100%"
          />
          <TextInput
            label={t('artifactTitle')}
            isOptional
            value={artTitle}
            onChange={(v) => setArtTitle(v)}
            width="100%"
          />
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              size="sm"
              label={t('cancel')}
              onClick={() => setArtModalSpec(null)}
            />
            <Button
              variant="primary"
              size="sm"
              label={t('createArtifact')}
              isLoading={creatingArt}
              isDisabled={!artSlug.trim() || creatingArt}
              onClick={() => void handleCreateSpecArtifact()}
            />
          </div>
        </div>
      </AppDialog>
    </div>
  );
}
