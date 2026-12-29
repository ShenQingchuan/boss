import { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Divider } from '@astryxdesign/core/Divider';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  KANBAN_LANE_IDS,
  type KanbanCardView,
  type KanbanLaneId,
  type KanbanPriority,
  type SpecListItem,
} from '../../shared/types.ts';
import { api, ApiError } from '../lib/api.ts';
import { navigate, specHref } from '../lib/router.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import { AppDialog, AppDrawer, PriorityBadge, SpecStatusBadge } from '../components/UiPrimitives.tsx';
import {
  ArchiveIcon,
  CircleCheckIcon,
  SaveIcon,
  TrashIcon,
  WrenchIcon,
} from '../components/Icons.tsx';

export function KanbanCardDrawer({
  wid,
  card,
  specs,
  boardMode,
  onClose,
  onMutated,
}: {
  wid: string;
  card: KanbanCardView | null;
  specs: SpecListItem[];
  boardMode: 'serial' | 'parallel';
  onClose: () => void;
  onMutated: () => Promise<void>;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);

  const [title, setTitle] = useState('');
  const [lane, setLane] = useState<KanbanLaneId>('backlog');
  const [spec, setSpec] = useState('');
  const [priority, setPriority] = useState<KanbanPriority>('medium');
  const [assigned, setAssigned] = useState('');
  const [worktree, setWorktree] = useState('');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);

  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveResult, setArchiveResult] = useState('');
  const [archiveFiles, setArchiveFiles] = useState('');

  useEffect(() => {
    if (!card) return;
    setTitle(card.title);
    setLane(card.lane);
    setSpec(card.spec);
    setPriority(card.priority);
    setAssigned(card.assigned ?? '');
    setWorktree(card.worktree ?? '');
    setBody(card.body ?? '');
    setArchiveOpen(false);
    setArchiveResult(t('archiveResultDefault'));
    setArchiveFiles('');
  }, [card, t]);

  if (!card) return null;

  const handleSave = async (force = false) => {
    setSaving(true);
    try {
      await api.updateCard(wid, card.id, {
        title: title.trim() || card.title,
        lane,
        spec,
        priority,
        assigned: assigned.trim() || undefined,
        worktree: worktree.trim() || undefined,
        body,
        ...(force ? { force: true } : {}),
      });
      await onMutated();
      pushToast(t('saved'), 'ok');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && !force) {
        if (window.confirm(`${t('wipExceeded')}\n\n${err.message}\n\n${t('forceMove')}?`)) {
          setSaving(false);
          await handleSave(true);
          return;
        }
      } else {
        pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = async () => {
    setSaving(true);
    try {
      const changedFiles = archiveFiles
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await api.archiveCard(wid, card.id, {
        result: archiveResult.trim() || t('archiveResultDefault'),
        changedFiles,
      });
      setArchiveOpen(false);
      onClose();
      await onMutated();
      pushToast(t('archiveCard'), 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(t('deleteConfirm'))) return;
    setSaving(true);
    try {
      await api.deleteCard(wid, card.id);
      onClose();
      await onMutated();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const laneOptions = KANBAN_LANE_IDS.map((l) => ({ value: l, label: t(`lane_${l}` as const) }));
  const priorityOptions = (['high', 'medium', 'low'] as const).map((p) => ({
    value: p,
    label: t(`priority_${p}` as const),
  }));
  const specOptions = [
    ...(!specs.some((s) => `.agents/specs/${s.name}/README.md` === spec)
      ? [{ value: spec, label: spec }]
      : []),
    ...specs.map((s) => ({
      value: `.agents/specs/${s.name}/README.md`,
      label: `${s.frontmatter.title} (${s.name})`,
    })),
  ];

  return (
    <AppDrawer
      open
      onClose={onClose}
      width={540}
      title={
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-[12px] text-[var(--color-text-secondary)] shrink-0">
            {card.id}
          </span>
          <PriorityBadge priority={card.priority} />
          <span className="truncate font-semibold text-[14px]">{card.title}</span>
        </div>
      }
    >
      <div className="space-y-6">
        {card.validationIssues.length > 0 ? (
          <Banner
            status="error"
            title={t('specErrorBadge')}
            description={card.validationIssues.map((i) => i.message).join(' · ')}
          />
        ) : null}

        {/* Edit fields */}
        <div className="space-y-3.5">
          <TextInput
            label={t('cardTitle')}
            value={title}
            onChange={(v) => setTitle(v)}
            width="100%"
          />

          <div className="grid grid-cols-2 gap-3">
            <Selector
              label={t('cardLane')}
              value={lane}
              onChange={(v) => {
                if (v) setLane(v as KanbanLaneId);
              }}
              options={laneOptions}
              width="100%"
            />
            <Selector
              label={t('cardPriority')}
              value={priority}
              onChange={(v) => {
                if (v) setPriority(v as KanbanPriority);
              }}
              options={priorityOptions}
              width="100%"
            />
          </div>

          <Selector
            label={t('cardSpec')}
            value={spec}
            onChange={(v) => {
              if (v) setSpec(v);
            }}
            options={specOptions}
            width="100%"
          />

          <div className="grid grid-cols-2 gap-3">
            <TextInput
              label={t('cardAssigned')}
              value={assigned}
              onChange={(v) => setAssigned(v)}
              placeholder="AI"
              width="100%"
            />
            <TextInput
              label={`${t('cardWorktree')}${boardMode === 'parallel' ? ' *' : ''}`}
              value={worktree}
              onChange={(v) => setWorktree(v)}
              placeholder="feat/my-branch"
              width="100%"
            />
          </div>

          <TextArea
            label={t('cardBody')}
            value={body}
            onChange={(v) => setBody(v)}
            rows={4}
            width="100%"
          />
        </div>

        {/* Linked Spec summary & Acceptance */}
        {card.specMeta ? (
          <section className="rounded-[var(--radius-md)] bg-[var(--color-background-muted)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Link
                href={specHref(wid, card.specMeta.name)}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(specHref(wid, card.specMeta!.name));
                }}
              >
                <span className="text-[13.5px] font-semibold">{card.specMeta.title}</span>
              </Link>
              <SpecStatusBadge status={card.specMeta.status} />
            </div>
            {card.specMeta.summary ? (
              <Text size="sm" color="secondary">
                {card.specMeta.summary}
              </Text>
            ) : null}
            {card.specMeta.acceptance.length > 0 ? (
              <div className="pt-2 border-t border-[var(--color-border)] space-y-2">
                <div className="flex items-center gap-1.5">
                  <CircleCheckIcon size={13} className="text-[var(--color-icon-secondary)]" />
                  <Text size="xsm" weight="semibold" color="secondary">
                    {t('acceptanceCriteria')}
                  </Text>
                </div>
                <div className="space-y-1.5 pointer-events-none">
                  {card.specMeta.acceptance.map((item, idx) => (
                    <CheckboxInput
                      key={idx}
                      size="sm"
                      value={item.checked}
                      label={item.text}
                      onChange={() => {}}
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Linked Engineering Units */}
        {card.linkedEngineering.length > 0 ? (
          <section className="space-y-2">
            <div className="flex items-center gap-1.5">
              <WrenchIcon size={14} className="text-[var(--color-icon-secondary)]" />
              <Text size="xsm" weight="semibold" color="secondary">
                {t('linkedEngineering')}
              </Text>
            </div>
            {card.linkedEngineering.map((u) => (
              <div
                key={u.unit}
                className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background-card)] px-3 py-2.5"
              >
                <div className="font-mono text-[11px] text-[var(--color-text-secondary)]">
                  {u.unit}
                </div>
                <div className="text-[13px] font-medium text-[var(--color-text-primary)]">
                  {u.title}
                </div>
              </div>
            ))}
          </section>
        ) : null}

        <Divider />

        {/* Actions */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              isLoading={saving}
              icon={<SaveIcon size={14} />}
              label={t('saveCard')}
              onClick={() => void handleSave(false)}
            />
            <Button
              variant="secondary"
              size="sm"
              isDisabled={saving}
              icon={<ArchiveIcon size={14} />}
              label={t('archiveCard')}
              onClick={() => setArchiveOpen(true)}
            />
          </div>
          <span className="bw-danger-icon inline-flex">
            <Button
              variant="destructive"
              size="sm"
              isDisabled={saving}
              icon={<TrashIcon size={14} />}
              label={t('deleteCard')}
              onClick={() => void handleDelete()}
            />
          </span>
        </div>
      </div>

      <AppDialog
        open={archiveOpen}
        title={t('archiveTitle')}
        onClose={() => setArchiveOpen(false)}
      >
        <div className="space-y-4">
          <TextInput
            label={t('archiveResultLabel')}
            value={archiveResult}
            onChange={(v) => setArchiveResult(v)}
            width="100%"
          />
          <TextInput
            label={t('archiveFilesLabel')}
            value={archiveFiles}
            onChange={(v) => setArchiveFiles(v)}
            placeholder="src/a.ts, src/b.tsx"
            width="100%"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              label={t('cancel')}
              onClick={() => setArchiveOpen(false)}
            />
            <Button
              variant="primary"
              label={t('archiveCard')}
              isLoading={saving}
              onClick={() => void handleArchive()}
            />
          </div>
        </div>
      </AppDialog>
    </AppDrawer>
  );
}
