import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import {
  SPEC_STATUSES,
  type SpecDetail,
  type SpecStatus,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { artifactHref, engineeringHref, kanbanCardHref, navigate } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import { MarkdownDocEditor } from '../components/MarkdownDocEditor.tsx';
import { ArtifactTypeIcon, SpecStatusBadge } from '../components/UiPrimitives.tsx';
import {
  CircleCheckIcon,
  FileTextIcon,
  KanbanIcon,
  LayersIcon,
  PencilLineIcon,
  PlusIcon,
  SaveIcon,
  WrenchIcon,
  XIcon,
} from '../components/Icons.tsx';

export function SpecDetailPane({
  wid,
  spec,
  onSaved,
  onSelectDoc,
  onNewSpecArtifact,
}: {
  wid: string;
  spec: SpecDetail;
  onSaved: (next: SpecDetail) => void;
  onSelectDoc: (docRel: string) => void;
  onNewSpecArtifact: (specName: string) => void;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);

  const [editingMeta, setEditingMeta] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [title, setTitle] = useState(spec.frontmatter.title);
  const [status, setStatus] = useState<SpecStatus>(spec.frontmatter.status);
  const [owner, setOwner] = useState(spec.frontmatter.owner ?? '');
  const [tagsText, setTagsText] = useState(spec.frontmatter.tags.join(', '));

  useEffect(() => {
    setEditingMeta(false);
    setTitle(spec.frontmatter.title);
    setStatus(spec.frontmatter.status);
    setOwner(spec.frontmatter.owner ?? '');
    setTagsText(spec.frontmatter.tags.join(', '));
  }, [spec.name, spec.frontmatter.title, spec.frontmatter.status, spec.frontmatter.owner, spec.frontmatter.tags.join(',')]);

  const handleQuickStatus = async (nextStatus: SpecStatus) => {
    try {
      const res = await api.updateSpec(wid, spec.name, {
        frontmatter: { ...spec.frontmatter, status: nextStatus },
      });
      onSaved(res.spec);
      pushToast(t('saved'), 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    }
  };

  const handleSaveMeta = async () => {
    setSavingMeta(true);
    try {
      const tags = tagsText
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const res = await api.updateSpec(wid, spec.name, {
        frontmatter: {
          ...spec.frontmatter,
          title: title.trim() || spec.name,
          status,
          owner: owner.trim() || undefined,
          tags,
        },
      });
      onSaved(res.spec);
      setEditingMeta(false);
      pushToast(t('saved'), 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setSavingMeta(false);
    }
  };

  const statusOptions = SPEC_STATUSES.map((s) => ({
    value: s,
    label: t(`status_${s}` as const),
  }));

  const doneCount = spec.acceptance.filter((a) => a.checked).length;

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-w-0 min-h-0 overflow-hidden bg-[var(--color-background-surface)]">
      {/* Main live-editing document column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {/* Compact Frontmatter Header */}
        <header className="shrink-0 px-5 py-3 border-b border-[var(--color-border)] bg-[var(--color-background-surface)] space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11.5px] font-mono text-[var(--color-text-secondary)]">
                  {spec.name}
                  {spec.activeDoc !== 'README.md' ? ` / ${spec.activeDoc}` : ''}
                </span>
                <SpecStatusBadge status={spec.frontmatter.status} quiet />
                {spec.frontmatter.owner ? (
                  <span className="text-[11.5px] text-[var(--color-text-secondary)]">
                    · {spec.frontmatter.owner}
                  </span>
                ) : null}
                <span className="text-[11.5px] text-[var(--color-text-secondary)] bw-tabular">
                  · {spec.frontmatter.updated}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-[16px] font-semibold tracking-tight text-[var(--color-text-primary)] truncate">
                  {spec.activeDoc === 'README.md' ? spec.frontmatter.title : spec.activeDocTitle}
                </h1>
                {spec.frontmatter.tags.map((tag) => (
                  <Token key={tag} label={`#${tag}`} size="sm" color="gray" />
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="w-[116px]">
                <Selector
                  size="sm"
                  label="Status"
                  isLabelHidden
                  value={spec.frontmatter.status}
                  onChange={(v) => {
                    if (v) void handleQuickStatus(v as SpecStatus);
                  }}
                  options={statusOptions}
                  width="100%"
                />
              </div>
              <Button
                variant={editingMeta ? 'primary' : 'secondary'}
                size="sm"
                label={t('editMeta')}
                icon={<PencilLineIcon size={13} />}
                onClick={() => setEditingMeta((v) => !v)}
              />
            </div>
          </div>

          {editingMeta ? (
            <div className="pt-2 border-t border-[var(--color-border)] space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <TextInput
                  size="sm"
                  label={t('cardTitle')}
                  value={title}
                  onChange={(v) => setTitle(v)}
                  width="100%"
                />
                <TextInput
                  size="sm"
                  label={t('owner')}
                  value={owner}
                  onChange={(v) => setOwner(v)}
                  placeholder="@handle"
                  width="100%"
                />
                <TextInput
                  size="sm"
                  label={t('tags')}
                  value={tagsText}
                  onChange={(v) => setTagsText(v)}
                  placeholder="auth, export"
                  width="100%"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  label={t('cancel')}
                  icon={<XIcon size={13} />}
                  onClick={() => {
                    setTitle(spec.frontmatter.title);
                    setStatus(spec.frontmatter.status);
                    setOwner(spec.frontmatter.owner ?? '');
                    setTagsText(spec.frontmatter.tags.join(', '));
                    setEditingMeta(false);
                  }}
                />
                <Button
                  variant="primary"
                  size="sm"
                  label={savingMeta ? t('saving') : t('saveSpec')}
                  icon={<SaveIcon size={13} />}
                  isLoading={savingMeta}
                  onClick={() => void handleSaveMeta()}
                />
              </div>
            </div>
          ) : null}
        </header>

        {/* Live Notion-like Studio Docs Editor */}
        <MarkdownDocEditor
          docKey={`spec:${wid}:${spec.name}:${spec.activeDoc}`}
          markdown={spec.markdown}
          openLiveDoc={(langTag) =>
            api.openSpecDoc(wid, spec.name, { doc: spec.activeDoc, lang: langTag })
          }
          onReloadSource={async () => {
            const res = await api.getSpec(wid, spec.name, spec.activeDoc);
            onSaved(res.spec);
            return res.spec.markdown;
          }}
          onSaveSource={async (nextMarkdown) => {
            const res = await api.updateSpec(wid, spec.name, {
              doc: spec.activeDoc,
              markdown: nextMarkdown,
            });
            onSaved(res.spec);
          }}
        />
      </div>

      {/* Right link rail */}
      <aside className="w-full lg:w-[290px] shrink-0 border-t lg:border-t-0 lg:border-l border-[var(--color-border)] bg-[var(--color-background-body)] overflow-y-auto bw-scroll p-4 space-y-5">
        {spec.docs.length > 1 ? (
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <FileTextIcon size={14} className="text-[var(--color-icon-secondary)]" />
                <Text size="xsm" weight="semibold" color="secondary">
                  {t('unitDocs')}
                </Text>
              </div>
              <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                {spec.docs.length}
              </Text>
            </div>
            <div className="space-y-1">
              {spec.docs.map((d) => {
                const active = d.relPath === spec.activeDoc;
                return (
                  <button
                    key={d.relPath}
                    type="button"
                    data-active={active ? 'true' : 'false'}
                    onClick={() => onSelectDoc(d.relPath)}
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

        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <LayersIcon size={14} className="text-[var(--color-icon-secondary)]" />
              <Text size="xsm" weight="semibold" color="secondary">
                {t('specArtifacts')}
              </Text>
              <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                {spec.artifacts.length}
              </Text>
            </div>
            <Button
              variant="ghost"
              size="sm"
              label={t('newSpecArtifact')}
              icon={<PlusIcon size={12} />}
              onClick={() => onNewSpecArtifact(spec.name)}
            />
          </div>
          {spec.artifacts.length === 0 ? (
            <Text type="supporting" size="xsm" color="secondary">
              {t('noSpecArtifacts')}
            </Text>
          ) : (
            <div className="space-y-1.5">
              {spec.artifacts.map((art) => (
                <button
                  key={art.id}
                  type="button"
                  onClick={() => navigate(artifactHref(wid, 'spec', art.slug, spec.name))}
                  className="flex w-full items-center gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background-surface)] px-3 py-2 text-left transition-colors hover:border-[var(--color-border-emphasized)] hover:bg-[var(--color-overlay-hover)]"
                >
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--color-background-muted)]">
                    <ArtifactTypeIcon type={art.type} size={15} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium truncate text-[var(--color-text-primary)]">
                      {art.title}
                    </div>
                    <div className="text-[11px] font-mono text-[var(--color-text-secondary)]">
                      {art.type}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {spec.acceptance.length > 0 ? (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <CircleCheckIcon size={14} className="text-[var(--color-icon-secondary)]" />
                <Text size="xsm" weight="semibold" color="secondary">
                  {t('acceptanceCriteria')}
                </Text>
              </div>
              <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                {doneCount}/{spec.acceptance.length}
              </Text>
            </div>
            <div className="space-y-2">
              {spec.acceptance.map((item, idx) => (
                <div key={idx} className="pointer-events-none">
                  <CheckboxInput
                    size="sm"
                    value={item.checked}
                    isDisabled={false}
                    label={item.text}
                    onChange={() => {}}
                  />
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <KanbanIcon size={14} className="text-[var(--color-icon-secondary)]" />
              <Text size="xsm" weight="semibold" color="secondary">
                {t('linkedKanban')}
              </Text>
            </div>
            <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
              {spec.kanbanCards.length}
            </Text>
          </div>
          {spec.kanbanCards.length === 0 ? (
            <Text type="supporting" size="xsm" color="secondary">
              {t('noLinkedCards')}
            </Text>
          ) : (
            <div className="space-y-1.5">
              {spec.kanbanCards.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => navigate(kanbanCardHref(wid, card.id))}
                  className="bw-kanban-card w-full text-left px-3 py-2 space-y-0.5"
                >
                  <div className="flex items-center justify-between text-[11px] text-[var(--color-text-secondary)]">
                    <span className="font-mono">{card.id}</span>
                    <span>{t(`lane_${card.lane}` as const)}</span>
                  </div>
                  <div className="text-[12.5px] font-medium text-[var(--color-text-primary)] truncate">
                    {card.title}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <WrenchIcon size={14} className="text-[var(--color-icon-secondary)]" />
              <Text size="xsm" weight="semibold" color="secondary">
                {t('linkedEngineering')}
              </Text>
            </div>
            <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
              {spec.engineeringUnits.length}
            </Text>
          </div>
          {spec.engineeringUnits.length === 0 ? (
            <Text type="supporting" size="xsm" color="secondary">
              {t('noLinkedEngineering')}
            </Text>
          ) : (
            <div className="space-y-1.5">
              {spec.engineeringUnits.map((unit) => (
                <button
                  key={unit.unit}
                  type="button"
                  onClick={() => navigate(engineeringHref(wid, unit.unit))}
                  className="bw-kanban-card w-full text-left px-3 py-2 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-[var(--color-text-secondary)] truncate">
                      {unit.unit}
                    </span>
                    {unit.status ? (
                      <span className="text-[11px] text-[var(--color-text-secondary)] shrink-0">
                        {unit.status}
                      </span>
                    ) : null}
                  </div>
                  <div className="text-[12.5px] font-medium text-[var(--color-text-primary)] truncate">
                    {unit.title}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}
