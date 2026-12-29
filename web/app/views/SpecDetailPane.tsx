import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Divider } from '@astryxdesign/core/Divider';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Markdown } from '@astryxdesign/core/Markdown';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import {
  SPEC_STATUSES,
  type SpecDetail,
  type SpecStatus,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { artifactHref, kanbanCardHref, navigate } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import { SpecRichEditor, type SpecRichEditorHandle } from '../components/SpecRichEditor.tsx';
import { ArtifactTypeIcon, SpecStatusBadge } from '../components/UiPrimitives.tsx';
import {
  CircleCheckIcon,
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
  onNewSpecArtifact,
}: {
  wid: string;
  spec: SpecDetail;
  onSaved: (next: SpecDetail) => void;
  onNewSpecArtifact: (specName: string) => void;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState(spec.frontmatter.title);
  const [status, setStatus] = useState<SpecStatus>(spec.frontmatter.status);
  const [owner, setOwner] = useState(spec.frontmatter.owner ?? '');
  const [tagsText, setTagsText] = useState(spec.frontmatter.tags.join(', '));
  const [markdown, setMarkdown] = useState(spec.markdown);
  const editorRef = useRef<SpecRichEditorHandle | null>(null);

  useEffect(() => {
    setEditing(false);
    setTitle(spec.frontmatter.title);
    setStatus(spec.frontmatter.status);
    setOwner(spec.frontmatter.owner ?? '');
    setTagsText(spec.frontmatter.tags.join(', '));
    setMarkdown(spec.markdown);
  }, [spec.name, spec.frontmatter.updated, spec.markdown]);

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

  const handleSave = async () => {
    setSaving(true);
    try {
      const tags = tagsText
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const latestMarkdown = editorRef.current ? editorRef.current.getMarkdown() : markdown;
      const res = await api.updateSpec(wid, spec.name, {
        frontmatter: {
          ...spec.frontmatter,
          title: title.trim() || spec.name,
          status,
          owner: owner.trim() || undefined,
          tags,
        },
        markdown: latestMarkdown,
      });
      onSaved(res.spec);
      setEditing(false);
      pushToast(t('saved'), 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const statusOptions = SPEC_STATUSES.map((s) => ({
    value: s,
    label: t(`status_${s}` as const),
  }));

  const doneCount = spec.acceptance.filter((a) => a.checked).length;

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-w-0 min-h-0 overflow-hidden bg-[var(--color-background-surface)]">
      {/* Main editorial reader / editor */}
      <div className="flex-1 overflow-y-auto bw-scroll px-8 py-7 lg:px-12 min-w-0">
        <div className="max-w-[700px] mx-auto space-y-6">
          {/* Header */}
          <header className="space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[12px] font-mono text-[var(--color-text-secondary)]">
                    {spec.name}
                  </span>
                  <SpecStatusBadge status={spec.frontmatter.status} />
                </div>

                {editing ? (
                  <TextInput
                    label={t('cardTitle')}
                    isLabelHidden
                    value={title}
                    onChange={(v) => setTitle(v)}
                    size="lg"
                    width="100%"
                  />
                ) : (
                  <Heading level={1}>
                    {spec.frontmatter.title}
                  </Heading>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0 pt-1">
                {editing ? (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      label={t('cancel')}
                      icon={<XIcon size={14} />}
                      onClick={() => {
                        setTitle(spec.frontmatter.title);
                        setStatus(spec.frontmatter.status);
                        setOwner(spec.frontmatter.owner ?? '');
                        setTagsText(spec.frontmatter.tags.join(', '));
                        setMarkdown(spec.markdown);
                        setEditing(false);
                      }}
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      label={saving ? t('saving') : t('saveSpec')}
                      icon={<SaveIcon size={14} />}
                      isLoading={saving}
                      onClick={() => void handleSave()}
                    />
                  </>
                ) : (
                  <>
                    <div className="w-[126px]">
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
                      variant="secondary"
                      size="sm"
                      label={t('editSpec')}
                      icon={<PencilLineIcon size={14} />}
                      onClick={() => setEditing(true)}
                    />
                  </>
                )}
              </div>
            </div>

            {!editing ? (
              <div className="flex items-center gap-x-4 gap-y-1.5 flex-wrap text-[12.5px] text-[var(--color-text-secondary)]">
                {spec.frontmatter.owner ? (
                  <span>
                    {t('owner')}:{' '}
                    <span className="font-medium text-[var(--color-text-primary)]">
                      {spec.frontmatter.owner}
                    </span>
                  </span>
                ) : null}
                <span className="bw-tabular">
                  {t('updated')}: {spec.frontmatter.updated}
                </span>
                {spec.frontmatter.tags.length > 0 ? (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {spec.frontmatter.tags.map((tag) => (
                      <Token key={tag} label={`#${tag}`} size="sm" color="gray" />
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <Selector
                  size="sm"
                  label="Status"
                  value={status}
                  onChange={(v) => {
                    if (v) setStatus(v as SpecStatus);
                  }}
                  options={statusOptions}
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
            )}
          </header>

          <Divider />

          {/* Inline attached Spec Artifacts */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <LayersIcon size={14} className="text-[var(--color-icon-secondary)]" />
                <Text size="sm" weight="semibold" color="secondary">
                  {t('specArtifacts')}
                </Text>
                <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                  {spec.artifacts.length}
                </Text>
              </div>
              <Button
                variant="secondary"
                size="sm"
                label={t('newSpecArtifact')}
                icon={<PlusIcon size={13} />}
                onClick={() => onNewSpecArtifact(spec.name)}
              />
            </div>

            {spec.artifacts.length === 0 ? (
              <Text type="supporting" size="xsm" color="secondary">
                {t('noSpecArtifacts')}
              </Text>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {spec.artifacts.map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => navigate(artifactHref(wid, 'spec', art.slug, spec.name))}
                    className="flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background-card)] px-3.5 py-2.5 text-left transition-colors hover:border-[var(--color-border-emphasized)] hover:bg-[var(--color-overlay-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
                  >
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--color-background-muted)] text-[var(--color-icon-primary)]">
                      <ArtifactTypeIcon type={art.type} size={16} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium truncate text-[var(--color-text-primary)]">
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

          <Divider />

          {/* Markdown Body */}
          <div className="pb-10">
            {editing ? (
              <SpecRichEditor
                ref={editorRef}
                docKey={spec.name}
                value={markdown}
                onChange={setMarkdown}
                isDisabled={saving}
              />
            ) : (
              <div className="bw-markdown">
                <Markdown contentWidth={700} headingLevelStart={2}>
                  {spec.markdown}
                </Markdown>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right link rail — restrained, separated by whitespace & surface tint */}
      <aside className="w-full lg:w-[290px] shrink-0 border-t lg:border-t-0 lg:border-l border-[var(--color-border)] bg-[var(--color-background-body)] overflow-y-auto bw-scroll p-5 space-y-6">
        {spec.acceptance.length > 0 ? (
          <section className="space-y-3">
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

        <section className="space-y-2.5">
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
            <div className="space-y-2">
              {spec.kanbanCards.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => navigate(kanbanCardHref(wid, card.id))}
                  className="bw-kanban-card w-full text-left px-3 py-2.5 space-y-1"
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

        <section className="space-y-2.5">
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
            <div className="space-y-2">
              {spec.engineeringUnits.map((unit) => (
                <div
                  key={unit.unit}
                  className="rounded-[var(--radius-md)] bg-[var(--color-background-surface)] px-3 py-2.5 space-y-0.5 border border-[var(--color-border)]"
                >
                  <div className="font-mono text-[11px] text-[var(--color-text-secondary)]">
                    {unit.unit}
                  </div>
                  <div className="text-[12.5px] font-medium text-[var(--color-text-primary)]">
                    {unit.title}
                  </div>
                  {unit.status ? (
                    <Text type="supporting" size="xsm" color="secondary">
                      {unit.status}
                    </Text>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}
