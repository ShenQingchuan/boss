import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Markdown } from '@astryxdesign/core/Markdown';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  KANBAN_LANE_IDS,
  type KanbanHistoryResponse,
  type KanbanLaneId,
  type KanbanPriority,
  type SpecListItem,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import { AppDialog, AppDrawer } from '../components/UiPrimitives.tsx';

export function CreateCardModal({
  open,
  wid,
  specs,
  defaultLane,
  onClose,
  onCreated,
}: {
  open: boolean;
  wid: string;
  specs: SpecListItem[];
  defaultLane: KanbanLaneId;
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);

  const [kind, setKind] = useState<'feat' | 'fix'>('feat');
  const [title, setTitle] = useState('');
  const [spec, setSpec] = useState('');
  const [lane, setLane] = useState<KanbanLaneId>(defaultLane);
  const [priority, setPriority] = useState<KanbanPriority>('medium');
  const [assigned, setAssigned] = useState('AI');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setLane(defaultLane);
      if (!spec && specs[0]) setSpec(`.agents/specs/${specs[0].name}/README.md`);
    }
  }, [open, defaultLane, spec, specs]);

  const handleCreate = async () => {
    if (!title.trim() || !spec || busy) return;
    setBusy(true);
    try {
      await api.createCard(wid, {
        kind,
        title: title.trim(),
        lane,
        spec,
        priority,
        assigned: assigned.trim() || undefined,
        body: body.trim() || undefined,
      });
      setTitle('');
      setBody('');
      onClose();
      await onCreated();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const laneOptions = KANBAN_LANE_IDS.map((l) => ({ value: l, label: t(`lane_${l}` as const) }));
  const priorityOptions = (['high', 'medium', 'low'] as const).map((p) => ({
    value: p,
    label: t(`priority_${p}` as const),
  }));
  const specOptions = specs.map((s) => ({
    value: `.agents/specs/${s.name}/README.md`,
    label: `${s.frontmatter.title} (${s.name})`,
  }));

  return (
    <AppDialog open={open} title={t('createCardTitle')} onClose={onClose}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <Selector
            label={t('cardKind')}
            value={kind}
            onChange={(v) => {
              if (v) setKind(v as 'feat' | 'fix');
            }}
            options={[
              { value: 'feat', label: 'feat' },
              { value: 'fix', label: 'fix' },
            ]}
            width="100%"
          />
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

        <TextInput
          label={t('cardTitle')}
          value={title}
          onChange={(v) => setTitle(v)}
          hasAutoFocus
          width="100%"
        />

        <Selector
          label={t('cardSpec')}
          description={t('specRequiredHint')}
          placeholder={t('selectSpecPlaceholder')}
          value={spec}
          onChange={(v) => setSpec(v)}
          options={specOptions}
          width="100%"
        />

        <TextInput
          label={t('cardAssigned')}
          value={assigned}
          onChange={(v) => setAssigned(v)}
          width="100%"
        />

        <TextArea
          label={t('cardBody')}
          value={body}
          onChange={(v) => setBody(v)}
          rows={3}
          width="100%"
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" label={t('cancel')} onClick={onClose} />
          <Button
            variant="primary"
            label={t('createAction')}
            isDisabled={!title.trim() || !spec}
            isLoading={busy}
            onClick={() => void handleCreate()}
          />
        </div>
      </div>
    </AppDialog>
  );
}

export function KanbanHistoryDrawer({
  open,
  history,
  onClose,
}: {
  open: boolean;
  history: KanbanHistoryResponse | null;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <AppDrawer open={open} onClose={onClose} title={t('historyArchive')} width={600}>
      {!history || !history.markdown.trim() ? (
        <div className="py-12 text-center">
          <Text type="supporting" color="secondary">
            {t('emptyHistory')}
          </Text>
        </div>
      ) : (
        <div className="bw-markdown">
          <Markdown contentWidth={560} headingLevelStart={2}>
            {history.markdown}
          </Markdown>
        </div>
      )}
    </AppDrawer>
  );
}
