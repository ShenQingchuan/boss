import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Heading, Text } from '@astryxdesign/core/Text';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { Spinner } from '@astryxdesign/core/Spinner';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  ARTIFACT_TYPES,
  type ArtifactScope,
  type ArtifactSummary,
  type ArtifactType,
  type GitWorktreeItem,
  type SpecListItem,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { artifactHref, navigate } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import {
  AppDialog,
  ArtifactTypeIcon,
  EmptyState,
  ScopeBadge,
} from '../components/UiPrimitives.tsx';
import { LayersIcon, MessageSquareIcon, PlusIcon } from '../components/Icons.tsx';
import { WorktreeSwitcher } from '../components/WorktreeSwitcher.tsx';

export function ArtifactsGallery({
  wid,
  refreshToken,
  worktrees = [],
  onRefreshWorktrees,
}: {
  wid: string;
  refreshToken: number;
  worktrees?: GitWorktreeItem[];
  onRefreshWorktrees?: () => void | Promise<void>;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);

  const [artifacts, setArtifacts] = useState<ArtifactSummary[]>([]);
  const [specs, setSpecs] = useState<SpecListItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [scopeFilter, setScopeFilter] = useState<'all' | ArtifactScope>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | ArtifactType>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [newScope, setNewScope] = useState<ArtifactScope>('project');
  const [newSpecName, setNewSpecName] = useState('');
  const [newType, setNewType] = useState<ArtifactType>('design');
  const [newSlug, setNewSlug] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const [artRes, specRes] = await Promise.all([api.listArtifacts(wid), api.listSpecs(wid)]);
      setArtifacts(artRes.artifacts);
      setSpecs(specRes.specs);
      if (!newSpecName && specRes.specs[0]) setNewSpecName(specRes.specs[0].name);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setLoading(false);
    }
  }, [wid, pushToast, t, newSpecName]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const filtered = useMemo(() => {
    return artifacts.filter((a) => {
      if (scopeFilter !== 'all' && a.scope !== scopeFilter) return false;
      if (typeFilter !== 'all' && a.type !== typeFilter) return false;
      return true;
    });
  }, [artifacts, scopeFilter, typeFilter]);

  const handleCreate = async () => {
    if (!newSlug.trim() || creating) return;
    if (newScope === 'spec' && !newSpecName) return;
    setCreating(true);
    try {
      const res = await api.createArtifact(wid, {
        scope: newScope,
        ...(newScope === 'spec' ? { specName: newSpecName } : {}),
        slug: newSlug.trim().toLowerCase(),
        type: newType,
        title: newTitle.trim() || newSlug.trim(),
      });
      setModalOpen(false);
      setNewSlug('');
      setNewTitle('');
      navigate(artifactHref(wid, res.artifact.scope, res.artifact.slug, res.artifact.specName));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setCreating(false);
    }
  };

  const specOptions = specs.map((s) => ({
    value: s.name,
    label: `${s.frontmatter.title} (${s.name})`,
  }));

  const typeOptions = ARTIFACT_TYPES.map((tp) => ({
    value: tp,
    label: `${t(`type_${tp}` as const)} (${tp})`,
  }));

  return (
    <main className="flex-1 overflow-y-auto bw-scroll px-6 py-8 md:px-10">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between gap-4 pb-5 flex-wrap">
          <div className="flex items-center gap-3 flex-wrap">
            <Heading level={1}>
              {t('artifactsTitle')}
            </Heading>
            <WorktreeSwitcher
              wid={wid}
              activeTab="artifacts"
              worktrees={worktrees}
              onRefresh={onRefreshWorktrees}
            />
            <SegmentedControl
              size="sm"
              label={t('artifactScope')}
              value={scopeFilter}
              onChange={(val) => setScopeFilter(val as 'all' | ArtifactScope)}
            >
              <SegmentedControlItem value="all" label={t('scopeAll')} />
              <SegmentedControlItem value="project" label={t('scopeProject')} />
              <SegmentedControlItem value="spec" label={t('scopeSpec')} />
            </SegmentedControl>
          </div>

          <Button
            variant="primary"
            icon={<PlusIcon size={15} />}
            label={t('newArtifact')}
            onClick={() => setModalOpen(true)}
          />
        </div>

        <Divider />

        {/* 5-type filter pills */}
        <div className="flex items-center gap-2 flex-wrap py-4">
          {(['all', ...ARTIFACT_TYPES] as const).map((tp) => {
            const active = typeFilter === tp;
            return (
              <Button
                key={tp}
                size="sm"
                variant={active ? 'primary' : 'secondary'}
                icon={tp !== 'all' ? <ArtifactTypeIcon type={tp} size={14} /> : undefined}
                label={tp === 'all' ? t('typeAll') : t(`type_${tp}` as const)}
                onClick={() => setTypeFilter(tp)}
              />
            );
          })}
        </div>

        {loading ? (
          <div className="py-20 flex items-center justify-center gap-2.5">
            <Spinner size="md" aria-label={t('loading')} />
            <Text type="supporting" color="secondary">
              {t('loading')}
            </Text>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-10">
            <EmptyState
              icon={<LayersIcon size={24} />}
              title={t('noArtifactsTitle')}
              description={t('noArtifactsDesc')}
              action={
                <Button
                  variant="primary"
                  icon={<PlusIcon size={15} />}
                  label={t('newArtifact')}
                  onClick={() => setModalOpen(true)}
                />
              }
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 mt-2">
            {filtered.map((art) => (
              <button
                key={art.id}
                type="button"
                onClick={() => navigate(artifactHref(wid, art.scope, art.slug, art.specName))}
                className="text-left rounded-[var(--radius-lg)] transition-shadow hover:shadow-[var(--shadow-md)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-2"
              >
                <Card elevation="low" padding={4}>
                  <div className="flex flex-col justify-between gap-5 min-w-0">
                    <div className="min-w-0 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-background-muted)] text-[var(--color-icon-primary)]">
                          <ArtifactTypeIcon type={art.type} size={18} />
                        </span>
                        <div className="min-w-0 max-w-[65%]">
                          <ScopeBadge scope={art.scope} specName={art.specName} />
                        </div>
                      </div>
                      <div className="space-y-0.5 min-w-0">
                        <div className="text-[14.5px] font-semibold truncate text-[var(--color-text-primary)]">
                          {art.title}
                        </div>
                        <div className="text-[11.5px] font-mono truncate text-[var(--color-text-secondary)]">
                          {art.relPath}
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-[var(--color-border)] flex items-center justify-between gap-2 text-[12px] text-[var(--color-text-secondary)] bw-tabular">
                      <span>{t(`type_${art.type}` as const)}</span>
                      <div className="flex items-center gap-2.5">
                        {art.openCommentCount > 0 ? (
                          <span className="inline-flex items-center gap-1 text-[var(--color-text-primary)] font-medium">
                            <MessageSquareIcon size={13} />
                            {art.openCommentCount}
                          </span>
                        ) : null}
                        <span>{art.updatedAt.slice(0, 10)}</span>
                      </div>
                    </div>
                  </div>
                </Card>
              </button>
            ))}
          </div>
        )}
      </div>

      <AppDialog
        open={modalOpen}
        title={t('newArtifact')}
        onClose={() => setModalOpen(false)}
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Text size="xsm" weight="semibold" color="secondary">
              {t('artifactScope')}
            </Text>
            <SegmentedControl
              size="sm"
              layout="fill"
              label={t('artifactScope')}
              value={newScope}
              onChange={(val) => setNewScope(val as ArtifactScope)}
            >
              <SegmentedControlItem value="project" label={t('scopeProject')} />
              <SegmentedControlItem value="spec" label={t('scopeSpec')} />
            </SegmentedControl>
          </div>

          {newScope === 'spec' ? (
            <Selector
              label={t('artifactSpec')}
              value={newSpecName}
              onChange={(v) => setNewSpecName(v)}
              options={specOptions}
              width="100%"
            />
          ) : null}

          <Selector
            label={t('artifactType')}
            value={newType}
            onChange={(v) => {
              if (v) setNewType(v as ArtifactType);
            }}
            options={typeOptions}
            width="100%"
          />

          <div>
            <TextInput
              label={t('artifactSlug')}
              value={newSlug}
              onChange={(v) => setNewSlug(v)}
              placeholder="architecture-map"
              hasAutoFocus
              width="100%"
            />
            <div className="text-[11.5px] text-[var(--color-text-secondary)] font-mono mt-1.5 break-all">
              {newScope === 'spec'
                ? `.agents/specs/${newSpecName || '<spec>'}/artifacts/${newSlug || '<folder>'}/`
                : `.agents/artifacts/${newSlug || '<folder>'}/`}
            </div>
          </div>

          <TextInput
            label={t('artifactTitleOptional')}
            value={newTitle}
            onChange={(v) => setNewTitle(v)}
            width="100%"
            onEnter={() => void handleCreate()}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              label={t('cancel')}
              onClick={() => setModalOpen(false)}
            />
            <Button
              variant="primary"
              label={t('createArtifact')}
              isDisabled={!newSlug.trim() || (newScope === 'spec' && !newSpecName)}
              isLoading={creating}
              onClick={() => void handleCreate()}
            />
          </div>
        </div>
      </AppDialog>
    </main>
  );
}
