import React from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { EmptyState as AstryxEmptyState } from '@astryxdesign/core/EmptyState';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Text } from '@astryxdesign/core/Text';
import { Toast } from '@astryxdesign/core/Toast';
import { Token } from '@astryxdesign/core/Token';
import type { ArtifactScope, ArtifactType, KanbanPriority, SpecStatus } from '../../shared/types.ts';
import type { SavedState } from './StudioBridge.ts';
import { useAppStore, useT } from '../store/useAppStore.ts';
import {
  FileCodeIcon,
  FileTextIcon,
  PaletteIcon,
  PenToolIcon,
  PresentationIcon,
} from './Icons.tsx';

type KnownSpecStatus = Exclude<SpecStatus, 'unknown'>;

const SPEC_STATUS_VARIANT: Record<KnownSpecStatus, 'neutral' | 'warning' | 'success' | 'info' | 'purple' | 'error'> = {
  draft: 'neutral',
  review: 'warning',
  approved: 'success',
  in_progress: 'info',
  shipped: 'purple',
  deprecated: 'error',
};

const SPEC_STATUS_DOT: Record<KnownSpecStatus, 'neutral' | 'warning' | 'success' | 'accent' | 'error'> = {
  draft: 'neutral',
  review: 'warning',
  approved: 'success',
  in_progress: 'accent',
  shipped: 'success',
  deprecated: 'error',
};

export function SpecStatusBadge({ status, quiet = false }: { status: SpecStatus; quiet?: boolean }) {
  const t = useT();
  if (status === 'unknown') return null;
  const label = t(`status_${status}` as const);
  if (quiet) {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 leading-none">
        <StatusDot variant={SPEC_STATUS_DOT[status] ?? 'neutral'} label={label} />
        <span className="text-[11.5px] leading-none text-[var(--color-text-secondary)]">
          {label}
        </span>
      </span>
    );
  }
  return <Badge label={label} variant={SPEC_STATUS_VARIANT[status] ?? 'neutral'} />;
}

export function SpecStatusDot({ status }: { status: SpecStatus }) {
  const t = useT();
  if (status === 'unknown') return null;
  const label = t(`status_${status}` as const);
  return (
    <span className="inline-flex items-center shrink-0" title={label}>
      <StatusDot variant={SPEC_STATUS_DOT[status] ?? 'neutral'} label={label} />
    </span>
  );
}

export function SavedStatusText({ state }: { state: SavedState }) {
  const t = useT();
  const label = t(`saveState_${state}` as const);
  const dotClass =
    state === 'unsaved'
      ? 'bg-amber-500/80'
      : state === 'saving' || state === 'reconnecting'
        ? 'bg-[var(--color-text-secondary)] animate-pulse'
        : 'bg-[var(--color-text-secondary)]/55';
  const textClass =
    state === 'unsaved'
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-[var(--color-text-secondary)]';
  return (
    <span className={`inline-flex items-center gap-1.5 text-[12px] leading-none whitespace-nowrap select-none ${textClass}`}>
      <span className={`inline-block h-1.5 w-1.5 rounded-full shrink-0 ${dotClass}`} />
      <span>{label}</span>
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: KanbanPriority }) {
  const t = useT();
  const variant = priority === 'high' ? 'error' : priority === 'medium' ? 'warning' : 'neutral';
  return <Badge label={t(`priority_${priority}` as const)} variant={variant} />;
}

export function ScopeBadge({ scope, specName }: { scope: ArtifactScope; specName?: string }) {
  const t = useT();
  if (scope === 'spec' && specName) {
    return <Token label={`spec/${specName}`} size="sm" color="blue" />;
  }
  return <Token label={t('project')} size="sm" color="gray" />;
}

export function ArtifactTypeIcon({ type, size = 16 }: { type: ArtifactType; size?: number }) {
  switch (type) {
    case 'page':
      return <FileCodeIcon size={size} />;
    case 'design':
      return <PaletteIcon size={size} />;
    case 'whiteboard':
      return <PenToolIcon size={size} />;
    case 'docs':
      return <FileTextIcon size={size} />;
    case 'slides':
      return <PresentationIcon size={size} />;
  }
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  isCompact = false,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  isCompact?: boolean;
}) {
  return (
    <div className="flex flex-1 items-center justify-center py-12 px-6">
      <AstryxEmptyState
        icon={icon}
        title={title}
        description={description}
        actions={action}
        isCompact={isCompact}
      />
    </div>
  );
}

export function AppDialog({
  open,
  title,
  subtitle,
  onClose,
  children,
  width = 520,
  purpose = 'form',
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  width?: number | string;
  purpose?: 'required' | 'form' | 'info';
}) {
  return (
    <Dialog
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      width={width}
      purpose={purpose}
      padding={0}
    >
      <div className="flex flex-col max-h-[82dvh]">
        <div className="px-5 pt-4 pb-3.5 shrink-0 border-b border-[var(--color-border)] bg-[var(--color-background-surface)]">
          <DialogHeader
            title={title}
            subtitle={subtitle}
            onOpenChange={(next) => {
              if (!next) onClose();
            }}
          />
        </div>
        <div className="px-5 pb-5 pt-4 overflow-y-auto bw-scroll flex-1">{children}</div>
      </div>
    </Dialog>
  );
}

export function AppDrawer({
  open,
  title,
  subtitle,
  onClose,
  children,
  width = 560,
}: {
  open: boolean;
  title: React.ReactNode;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  width?: number | string;
}) {
  const labelText = typeof title === 'string' ? title : 'Details';
  return (
    <Drawer
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      label={labelText}
      side="end"
      width={width}
      padding={0}
    >
      <div className="flex flex-col h-full min-h-0">
        <div className="px-5 pt-4 pb-3 shrink-0 border-b border-[var(--color-border)] bg-[var(--color-background-surface)]">
          <DrawerHeader
            title={title}
            subtitle={subtitle}
            onOpenChange={(next) => {
              if (!next) onClose();
            }}
          />
        </div>
        <div className="flex-1 overflow-y-auto bw-scroll p-5">{children}</div>
      </div>
    </Drawer>
  );
}

export function ToastHost() {
  const toasts = useAppStore((s) => s.toasts);
  const dismiss = useAppStore((s) => s.dismissToast);
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[80] flex flex-col gap-2 pointer-events-none">
      {toasts.map((item) => (
        <div key={item.id} className="pointer-events-auto">
          <Toast
            type={item.tone === 'error' ? 'error' : 'info'}
            body={item.message}
            isAutoHide={false}
            autoHideDuration={3600}
            onDismiss={() => dismiss(item.id)}
          />
        </div>
      ))}
    </div>
  );
}
