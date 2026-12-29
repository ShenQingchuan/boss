import { useCallback, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import {
  RichTextEditor,
  RichTextEditorAutoLinkPlugin,
  RichTextEditorLinkPopoverPlugin,
  RichTextEditorSelectionToolbar,
  RichTextEditorTablePlugin,
  RichTextEditorToolbar,
  markdownToEditorStateJSON,
  type RichTextEditorRef,
} from '@astryxdesign/richtext';
import { useT } from '../store/useAppStore.ts';
import { FileCodeIcon, FileTextIcon } from './Icons.tsx';

export type SpecEditorMode = 'rich' | 'source';

export interface SpecRichEditorHandle {
  getMarkdown: () => string;
  focus: () => void;
}

interface RichSeed {
  key: number;
  json: string;
}

function tryMarkdownToJson(md: string): string | null {
  try {
    return markdownToEditorStateJSON(md);
  } catch {
    return null;
  }
}

export function SpecRichEditor({
  ref,
  docKey,
  value,
  onChange,
  isDisabled = false,
  minHeight = 420,
}: {
  ref?: Ref<SpecRichEditorHandle>;
  docKey: string;
  value: string;
  onChange: (markdown: string) => void;
  isDisabled?: boolean;
  minHeight?: number;
}) {
  const t = useT();
  const editorRef = useRef<RichTextEditorRef | null>(null);
  const lastEmittedRef = useRef(value);

  const [initialState] = useState<{ mode: SpecEditorMode; seed: RichSeed | null; fallback: boolean }>(() => {
    const json = tryMarkdownToJson(value);
    if (json === null) {
      return { mode: 'source', seed: null, fallback: true };
    }
    return { mode: 'rich', seed: { key: 1, json }, fallback: false };
  });

  const [mode, setMode] = useState<SpecEditorMode>(initialState.mode);
  const [richSeed, setRichSeed] = useState<RichSeed | null>(initialState.seed);
  const [parseFallback, setParseFallback] = useState(initialState.fallback);

  const readCurrentMarkdown = useCallback((): string => {
    if (mode === 'rich' && editorRef.current) {
      return editorRef.current.getMarkdown();
    }
    return value;
  }, [mode, value]);

  useImperativeHandle(
    ref,
    () => ({
      getMarkdown: readCurrentMarkdown,
      focus: () => {
        if (mode === 'rich') {
          editorRef.current?.focus();
        }
      },
    }),
    [mode, readCurrentMarkdown],
  );

  const handleModeChange = (next: string) => {
    const nextMode: SpecEditorMode = next === 'source' ? 'source' : 'rich';
    if (nextMode === mode) return;

    if (nextMode === 'source') {
      const latest = editorRef.current ? editorRef.current.getMarkdown() : value;
      lastEmittedRef.current = latest;
      if (latest !== value) {
        onChange(latest);
      }
      setMode('source');
      return;
    }

    const json = tryMarkdownToJson(value);
    if (json === null) {
      setParseFallback(true);
      setMode('source');
      return;
    }
    setParseFallback(false);
    lastEmittedRef.current = value;
    setRichSeed((prev) => ({ key: (prev?.key ?? 0) + 1, json }));
    setMode('rich');
  };

  const handleRichChange = useCallback(() => {
    const instance = editorRef.current;
    if (!instance) return;
    const nextMd = instance.getMarkdown();
    if (nextMd === lastEmittedRef.current) return;
    lastEmittedRef.current = nextMd;
    onChange(nextMd);
  }, [onChange]);

  const handleSourceChange = useCallback(
    (nextMd: string) => {
      lastEmittedRef.current = nextMd;
      if (parseFallback) setParseFallback(false);
      onChange(nextMd);
    },
    [onChange, parseFallback],
  );

  return (
    <div className="space-y-3 bw-richtext-shell">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <SegmentedControl
          size="sm"
          label={t('editorMode')}
          value={mode}
          onChange={handleModeChange}
          isDisabled={isDisabled}
        >
          <SegmentedControlItem
            value="rich"
            label={t('editorModeRich')}
            icon={<FileTextIcon size={14} />}
          />
          <SegmentedControlItem
            value="source"
            label={t('editorModeSource')}
            icon={<FileCodeIcon size={14} />}
          />
        </SegmentedControl>

        <Text type="supporting" size="xsm" color="secondary">
          {parseFallback
            ? t('editorRichFallback')
            : mode === 'rich'
              ? t('editorRichHint')
              : t('editorSourceHint')}
        </Text>
      </div>

      {mode === 'rich' && richSeed ? (
        <div className="bw-richtext-editor">
          <RichTextEditor
            key={`${docKey}:${richSeed.key}`}
            ref={editorRef}
            namespace={`boss-spec-${docKey}`}
            label={t('editSpec')}
            isLabelHidden
            defaultValue={richSeed.json}
            onChange={handleRichChange}
            isDisabled={isDisabled}
            minHeight={minHeight}
            width="100%"
            hasAutoFocus
            toolbar={<RichTextEditorToolbar size="sm" />}
            plugins={{
              table: <RichTextEditorTablePlugin />,
              autoLink: <RichTextEditorAutoLinkPlugin />,
              linkPopover: <RichTextEditorLinkPopoverPlugin />,
              selectionToolbar: <RichTextEditorSelectionToolbar />,
            }}
          />
        </div>
      ) : (
        <TextArea
          label={t('editSpec')}
          isLabelHidden
          value={value}
          onChange={handleSourceChange}
          isDisabled={isDisabled}
          rows={24}
          width="100%"
          controlClassName="bw-app-textarea"
        />
      )}
    </div>
  );
}
