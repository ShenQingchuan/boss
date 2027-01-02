import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { IconButton } from '@astryxdesign/core/IconButton';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Spinner } from '@astryxdesign/core/Spinner';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { ArtifactScope, CommentThread, SessionStatus } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import {
  CircleCheckIcon,
  InspectElementIcon,
  MessageSquareIcon,
  RotateCcwIcon,
  SendIcon,
  SparklesIcon,
  XIcon,
} from './Icons.tsx';
import type { InspectedElement } from './StudioBridge.ts';

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

export function AskPane({
  wid,
  scope,
  slug,
  specName,
  refreshToken,
  canInspect = false,
  inspecting = false,
  selectedElement = null,
  onToggleInspect,
  onClearElement,
  onClose,
}: {
  wid: string;
  scope: ArtifactScope;
  slug: string;
  specName?: string;
  refreshToken: number;
  canInspect?: boolean;
  inspecting?: boolean;
  selectedElement?: InspectedElement | null;
  onToggleInspect?: () => void;
  onClearElement?: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const pushToast = useAppStore((s) => s.pushToast);

  const [threads, setThreads] = useState<CommentThread[]>([]);
  const [session, setSession] = useState<SessionStatus | null>(null);
  const [filter, setFilter] = useState<'open' | 'resolved' | 'all'>('open');
  const [draft, setDraft] = useState('');
  const [sendToAgent, setSendToAgent] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await api.listComments(wid, scope, slug, specName);
      setThreads(res.threads);
      setSession(res.session);
    } catch {
      // keep existing state on transient errors
    } finally {
      setLoading(false);
    }
  }, [wid, scope, slug, specName]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const handleSubmit = async () => {
    const text = draft.trim();
    if (!text || submitting) return;
    setSubmitting(true);
    try {
      const res = await api.createComment(wid, scope, slug, specName, {
        text,
        sendToAgent,
        ...(selectedElement
          ? {
              anchor: {
                selector: selectedElement.selector,
                label: selectedElement.label,
                x: selectedElement.x,
                y: selectedElement.y,
              },
            }
          : {}),
      });
      setDraft('');
      onClearElement?.();
      setThreads((prev) => [res.thread, ...prev]);
      if (res.session) setSession(res.session);
      if (sendToAgent) pushToast(t('sentToAgent'), 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async (cid: string) => {
    const text = (replyDrafts[cid] ?? '').trim();
    if (!text) return;
    try {
      const res = await api.patchComment(wid, scope, slug, specName, cid, {
        action: 'reply',
        reply: text,
      });
      setReplyDrafts((d) => ({ ...d, [cid]: '' }));
      setThreads((prev) => prev.map((th) => (th.id === cid ? res.thread : th)));
      if (res.session) setSession(res.session);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    }
  };

  const handleToggleStatus = async (thread: CommentThread) => {
    const next = thread.status === 'open' ? 'resolved' : 'open';
    try {
      const res = await api.patchComment(wid, scope, slug, specName, thread.id, {
        action: next === 'resolved' ? 'resolve' : 'reopen',
        status: next,
      });
      setThreads((prev) => prev.map((th) => (th.id === thread.id ? res.thread : th)));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    }
  };

  const handleSendExisting = async (thread: CommentThread) => {
    try {
      const res = await api.patchComment(wid, scope, slug, specName, thread.id, {
        action: 'send',
      });
      setThreads((prev) => prev.map((th) => (th.id === thread.id ? res.thread : th)));
      if (res.session) setSession(res.session);
      pushToast(t('sentToAgent'), 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errorGeneric'), 'error');
    }
  };

  const visible = threads.filter((th) => (filter === 'all' ? true : th.status === filter));
  const openCount = threads.filter((th) => th.status === 'open').length;

  return (
    <aside className="w-80 xl:w-[360px] shrink-0 border-l border-[var(--color-border)] bg-[var(--color-background-surface)] flex flex-col h-full min-h-0">
      <div className="px-4 py-3 border-b border-[var(--color-border)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquareIcon size={15} className="text-[var(--color-icon-secondary)] shrink-0" />
          <Text weight="semibold" size="sm">
            {t('commentsPane')}
          </Text>
          {openCount > 0 ? <Badge label={String(openCount)} variant="neutral" /> : null}
        </div>
        <IconButton
          variant="ghost"
          size="sm"
          label={t('close')}
          icon={<XIcon size={14} />}
          onClick={onClose}
        />
      </div>

      {/* Antigravity session status bar */}
      <div className="px-4 py-2 border-b border-[var(--color-border)] bg-[var(--color-background-muted)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <StatusDot
            variant={session?.ref ? (session.nudgeReady ? 'success' : 'warning') : 'neutral'}
            label={session?.ref ? t('agentBound') : t('agentUnbound')}
          />
          <Text type="supporting" size="xsm" maxLines={1}>
            {session?.ref
              ? session.info?.title || `${t('agentBound')} (${session.ref.session.slice(0, 8)})`
              : t('agentUnbound')}
          </Text>
        </div>
        {session?.pendingCount ? (
          <Badge label={`${session.pendingCount} pending`} variant="warning" />
        ) : null}
      </div>

      {/* Composer */}
      <div className="p-4 border-b border-[var(--color-border)] shrink-0 space-y-3">
        {selectedElement ? (
          <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background-muted)] px-2.5 py-2 flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="font-mono text-[11px] text-[var(--color-text-primary)] truncate">
                {selectedElement.selector}
              </div>
              {selectedElement.text ? (
                <div className="text-[11.5px] text-[var(--color-text-secondary)] truncate">
                  {selectedElement.text}
                </div>
              ) : null}
            </div>
            <IconButton
              variant="ghost"
              size="sm"
              label={t('clearSelection')}
              icon={<XIcon size={13} />}
              onClick={() => onClearElement?.()}
            />
          </div>
        ) : null}
        <TextArea
          label={t('askAgentTitle')}
          isLabelHidden
          value={draft}
          onChange={(val) => setDraft(val)}
          rows={3}
          size="sm"
          width="100%"
          placeholder={t('askPlaceholder')}
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckboxInput
              size="sm"
              value={sendToAgent}
              onChange={(checked) => setSendToAgent(checked)}
              label={t('sendToAgent')}
            />
            {canInspect ? (
              <IconButton
                variant={inspecting ? 'primary' : 'ghost'}
                size="sm"
                label={inspecting ? t('inspectElementActive') : t('inspectElement')}
                tooltip={inspecting ? t('inspectElementActive') : t('inspectElement')}
                icon={<InspectElementIcon size={14} />}
                onClick={() => onToggleInspect?.()}
              />
            ) : null}
          </div>
          <Button
            variant="primary"
            size="sm"
            isDisabled={!draft.trim()}
            isLoading={submitting}
            icon={<SendIcon size={13} />}
            label={sendToAgent ? t('sendToAgent') : t('commentOnly')}
            onClick={() => void handleSubmit()}
          />
        </div>
      </div>

      {/* Filter */}
      <div className="px-4 py-2.5 border-b border-[var(--color-border)] shrink-0">
        <SegmentedControl
          size="sm"
          layout="fill"
          label={t('commentsPane')}
          value={filter}
          onChange={(val) => setFilter(val as 'open' | 'resolved' | 'all')}
        >
          <SegmentedControlItem value="open" label={t('filterOpen')} />
          <SegmentedControlItem value="resolved" label={t('filterResolved')} />
          <SegmentedControlItem value="all" label={t('filterAll')} />
        </SegmentedControl>
      </div>

      {/* Thread list */}
      <div className="flex-1 overflow-y-auto bw-scroll p-4 space-y-3">
        {loading ? (
          <div className="py-8 flex items-center justify-center gap-2">
            <Spinner size="sm" aria-label={t('loading')} />
            <Text type="supporting" size="xsm" color="secondary">
              {t('loading')}
            </Text>
          </div>
        ) : visible.length === 0 ? (
          <div className="py-8 text-center px-2">
            <Text type="supporting" size="xsm" color="secondary">
              {t('noComments')}
            </Text>
          </div>
        ) : (
          visible.map((thread) => (
            <div
              key={thread.id}
              className={`rounded-[var(--radius-md)] border border-[var(--color-border)] p-3 space-y-2.5 ${
                thread.status === 'resolved'
                  ? 'bg-[var(--color-background-muted)]'
                  : 'bg-[var(--color-background-card)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                  {formatTime(thread.createdAt)}
                </Text>
                <div className="flex items-center gap-0.5">
                  {!thread.sentToAgent && thread.status === 'open' ? (
                    <IconButton
                      variant="ghost"
                      size="sm"
                      label={t('sendToAgent')}
                      tooltip={t('sendToAgent')}
                      icon={<SparklesIcon size={13} />}
                      onClick={() => void handleSendExisting(thread)}
                    />
                  ) : null}
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label={thread.status === 'open' ? t('resolve') : t('reopen')}
                    tooltip={thread.status === 'open' ? t('resolve') : t('reopen')}
                    icon={
                      thread.status === 'open' ? (
                        <CircleCheckIcon size={14} />
                      ) : (
                        <RotateCcwIcon size={14} />
                      )
                    }
                    onClick={() => void handleToggleStatus(thread)}
                  />
                </div>
              </div>

              {thread.anchor?.selector || thread.anchor?.label ? (
                <div className="rounded-[var(--radius-sm)] bg-[var(--color-background-muted)] px-2 py-1 text-[11px] font-mono text-[var(--color-text-secondary)] truncate">
                  {thread.anchor.selector || thread.anchor.label}
                </div>
              ) : null}

              <div className="space-y-2">
                {thread.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-[var(--radius-sm)] px-2.5 py-2 text-[12.5px] leading-relaxed ${
                      m.author === 'agent'
                        ? 'bg-[var(--color-accent-muted)]'
                        : 'bg-transparent'
                    }`}
                  >
                    <div className="mb-0.5">
                      <Text
                        type="supporting"
                        size="xsm"
                        weight="semibold"
                        color={m.author === 'agent' ? 'primary' : 'secondary'}
                      >
                        {m.author === 'agent' ? 'Antigravity' : 'You'}
                      </Text>
                    </div>
                    <div className="whitespace-pre-wrap break-words text-[var(--color-text-primary)]">
                      {m.text}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-1.5 pt-2 border-t border-[var(--color-border)]">
                <div className="flex-1 min-w-0">
                  <TextInput
                    size="sm"
                    label={t('reply')}
                    isLabelHidden
                    value={replyDrafts[thread.id] ?? ''}
                    onChange={(val) =>
                      setReplyDrafts((d) => ({ ...d, [thread.id]: val }))
                    }
                    onEnter={() => void handleReply(thread.id)}
                    placeholder={t('replyPlaceholder')}
                    width="100%"
                  />
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  label={t('reply')}
                  isDisabled={!(replyDrafts[thread.id] ?? '').trim()}
                  onClick={() => void handleReply(thread.id)}
                />
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
