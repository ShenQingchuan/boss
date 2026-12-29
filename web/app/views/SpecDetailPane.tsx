import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu';
import { StatusDot } from '@astryxdesign/core/StatusDot';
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
  CheckIcon,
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

const STATUS_DOT_VARIANT: Record<Exclude<SpecStatus, 'unknown'>, 'neutral' | 'warning' | 'success' | 'accent' | 'error'> = {
  draft: 'neutral',
  review: 'warning',
  approved: 'success',
  in_progress: 'accent',
  shipped: 'success',
  deprecated: 'error',
};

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
  const rightRailOpen = useAppStore((s) => s.rightRailOpen);

  const [editingMeta, setEditingMeta] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [title, setTitle] = useState(spec.frontmatter.title);
  const [status, setStatus] = useState<SpecStatus>(spec.frontmatter.status);
  const [owner, setOwner] = useState(spec.frontmatter.owner ?? '');
  const [tagsText, setTagsText] = useState(spec.frontmatter.tags.join(', '));

  const tagsKey = spec.frontmatter.tags.join(',');
  useEffect(() => {
    setEditingMeta(false);
    setTitle(spec.frontmatter.title);
    setStatus(spec.frontmatter.status);
    setOwner(spec.frontmatter.owner ?? '');
    setTagsText(spec.frontmatter.tags.join(', '));
  }, [spec.name, spec.frontmatter.title, spec.frontmatter.status, spec.frontmatter.owner, tagsKey]);

  const handleQuickStatus = async (nextStatus: SpecStatus) => {
    if (nextStatus === spec.frontmatter.status) return;
    try {
      const res = await api.updateSpec(wid, spec.name, {
        frontmatter: { ...spec.frontmatter, status: nextStatus },
      });
      onSaved(res.spec);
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

  const currentStatus = spec.frontmatter.status;
  const doneCount = spec.acceptance.filter((a) => a.checked).length;

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-w-0 min-h-0 overflow-hidden bg-[var(--color-background-surface)]">
      {/* Main live-editing document column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {/* Compact Frontmatter Header */}
        <header className="shrink-0 px-5 py-3 border-b border-[var(--color-border)] bg-[var(--color-background-surface)] space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap leading-none">
                <span className="text-[11.5px] font-mono leading-none text-[var(--color-text-secondary)]">
                  {spec.name}
                  {spec.activeDoc !== 'README.md' ? ` / ${spec.activeDoc}` : ''}
                </span>
                <SpecStatusBadge status={spec.frontmatter.status} quiet />
                {spec.frontmatter.owner ? (
                  <span className="text-[11.5px] leading-none text-[var(--color-text-secondary)]">
                    · {spec.frontmatter.owner}
                  </span>
                ) : null}
                <span className="text-[11.5px] leading-none text-[var(--color-text-secondary)] bw-tabular">
                  · {spec.frontmatter.updated}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-[16px] font-semibold leading-snug tracking-tight text-[var(--color-text-primary)] truncate">
                  {spec.activeDoc === 'README.md' ? spec.frontmatter.title : spec.activeDocTitle}
                </h1>
                {spec.frontmatter.tags.map((tag) => (
                  <Token key={tag} label={`#${tag}`} size="sm" color="gray" />
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <DropdownMenu
                placement="below"
                alignment="end"
                menuWidth={164}
                button={{
                  variant: currentStatus === 'unknown' ? 'ghost' : 'secondary',
                  size: 'sm',
                  label:
                    currentStatus === 'unknown'
                      ? t('statusPlaceholder')
                      : t(`status_${currentStatus}` as const),
                  icon:
                    currentStatus === 'unknown' ? undefined : (
                      <StatusDot
                        variant={STATUS_DOT_VARIANT[currentStatus]}
                        label={t(`status_${currentStatus}` as const)}
                      />
                    ),
                }}
              >
                {SPEC_STATUSES.map((st) => {
                  const label = t(`status_${st}` as const);
                  return (
                    <DropdownMenuItem
                      key={st}
                      label={
                        <span className="inline-flex items-center gap-2 text-[13px] leading-none">
                          <StatusDot variant={STATUS_DOT_VARIANT[st]} label={label} />
                          <span>{label}</span>
                        </span>
                      }
                      endContent={currentStatus === st ? <CheckIcon size={13} /> : undefined}
                      onClick={() => void handleQuickStatus(st)}
                    />
                  );
                })}
                {currentStatus !== 'unknown' ? (
                  <>
                    <DropdownMenuDivider />
                    <DropdownMenuItem
                      label={
                        <span className="inline-flex items-center gap-2 text-[13px] leading-none text-[var(--color-text-secondary)]">
                          <XIcon size={13} />
                          <span>{t('clearStatus')}</span>
                        </span>
                      }
                      onClick={() => void handleQuickStatus('unknown')}
                    />
                  </>
                ) : null}
              </DropdownMenu>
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
            <div className="pt-2.5 border-t border-[var(--color-border)] space-y-2.5">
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

        {/* Live Notion-like Studio Docs Editor (reuses pooled iframes across spec switches) */}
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

      {/* Collapsible Right link rail */}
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
          {spec.docs.length > 1 ? (
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2 min-h-[24px]">
                <div className="flex items-center gap-2 min-w-0">
                  <FileTextIcon size={15} className="text-[var(--color-icon-secondary)]" />
                  <span className="text-[12px] font-semibold leading-none text-[var(--color-text-secondary)]">
                    {t('unitDocs')}
                  </span>
                </div>
                <span className="text-[11.5px] leading-none text-[var(--color-text-secondary)] bw-tabular">
                  {spec.docs.length}
                </span>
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
            <div className="flex items-center justify-between gap-2 min-h-[24px]">
              <div className="flex items-center gap-2 min-w-0">
                <LayersIcon size={15} className="text-[var(--color-icon-secondary)]" />
                <span className="text-[12px] font-semibold leading-none text-[var(--color-text-secondary)]">
                  {t('specArtifacts')}
                </span>
                <span className="text-[11.5px] leading-none text-[var(--color-text-secondary)] bw-tabular">
                  {spec.artifacts.length}
                </span>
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
              <div className="flex items-center justify-between gap-2 min-h-[24px]">
                <div className="flex items-center gap-2 min-w-0">
                  <CircleCheckIcon size={15} className="text-[var(--color-icon-secondary)]" />
                  <span className="text-[12px] font-semibold leading-none text-[var(--color-text-secondary)]">
                    {t('acceptanceCriteria')}
                  </span>
                </div>
                <span className="text-[11.5px] leading-none text-[var(--color-text-secondary)] bw-tabular">
                  {doneCount}/{spec.acceptance.length}
                </span>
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
            <div className="flex items-center justify-between gap-2 min-h-[24px]">
              <div className="flex items-center gap-2 min-w-0">
                <KanbanIcon size={15} className="text-[var(--color-icon-secondary)]" />
                <span className="text-[12px] font-semibold leading-none text-[var(--color-text-secondary)]">
                  {t('linkedKanban')}
                </span>
              </div>
              <span className="text-[11.5px] leading-none text-[var(--color-text-secondary)] bw-tabular">
                {spec.kanbanCards.length}
              </span>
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
                    <div className="flex items-center justify-between text-[11px] leading-none text-[var(--color-text-secondary)]">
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
            <div className="flex items-center justify-between gap-2 min-h-[24px]">
              <div className="flex items-center gap-2 min-w-0">
                <WrenchIcon size={15} className="text-[var(--color-icon-secondary)]" />
                <span className="text-[12px] font-semibold leading-none text-[var(--color-text-secondary)]">
                  {t('linkedEngineering')}
                </span>
              </div>
              <span className="text-[11.5px] leading-none text-[var(--color-text-secondary)] bw-tabular">
                {spec.engineeringUnits.length}
              </span>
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
                    <div className="flex items-center justify-between gap-2 leading-none">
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
        </div>
      </aside>
    </div>
  );
}
