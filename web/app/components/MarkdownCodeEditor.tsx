/**
 * Astryx-themed Markdown code editor powered by `@astryxdesign/core/CodeBlock`'s
 * built-in `markdown` tokenizer and `--color-syntax-*` theme tokens.
 *
 * Uses a synced line-number gutter and a pixel-locked transparent textarea over
 * a syntax-highlighted `<pre><code>` layer — full-bleed, borderless, zero lag,
 * `spellCheck={false}`, Tab 2-space indent, and Cmd/Ctrl+S save.
 */
import { useMemo, useRef, type ReactNode } from 'react';
import { tokenize } from '@astryxdesign/core/CodeBlock';

const TOKEN_COLOR: Record<string, string> = {
  keyword: 'var(--color-syntax-keyword)',
  string: 'var(--color-syntax-string)',
  comment: 'var(--color-syntax-comment)',
  number: 'var(--color-syntax-number)',
  function: 'var(--color-syntax-function)',
  type: 'var(--color-syntax-type)',
  tag: 'var(--color-syntax-tag)',
  attribute: 'var(--color-syntax-attribute)',
  property: 'var(--color-syntax-property)',
  operator: 'var(--color-syntax-operator)',
  constant: 'var(--color-syntax-constant)',
  punctuation: 'var(--color-syntax-punctuation)',
  variable: 'var(--color-syntax-variable)',
};

function renderHighlightedLines(value: string): ReactNode[] {
  const lines = value.split('\n');
  let tokenLines: ReturnType<typeof tokenize> | null = null;
  try {
    tokenLines = tokenize(value, 'markdown');
  } catch {
    tokenLines = null;
  }

  return lines.map((line, idx) => {
    const tokens = tokenLines?.[idx];
    if (!tokens || tokens.length === 0) {
      return (
        <div key={idx} className="h-[24px] whitespace-pre">
          {line.length > 0 ? line : '\u200b'}
        </div>
      );
    }
    const parts: ReactNode[] = [];
    let cursor = 0;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (tok.start > cursor) {
        parts.push(line.slice(cursor, tok.start));
      }
      const color = TOKEN_COLOR[tok.type];
      const text = line.slice(tok.start, tok.end);
      parts.push(
        color ? (
          <span key={i} style={{ color }}>
            {text}
          </span>
        ) : (
          text
        ),
      );
      cursor = tok.end;
    }
    if (cursor < line.length) {
      parts.push(line.slice(cursor));
    }
    return (
      <div key={idx} className="h-[24px] whitespace-pre">
        {parts.length > 0 ? parts : '\u200b'}
      </div>
    );
  });
}

export function MarkdownCodeEditor({
  value,
  onChange,
  onSave,
  disabled = false,
  ariaLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  onSave?: () => void;
  disabled?: boolean;
  ariaLabel: string;
}) {
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const lineCount = useMemo(() => value.split('\n').length, [value]);
  const highlighted = useMemo(() => renderHighlightedLines(value), [value]);

  const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const { scrollTop, scrollLeft } = e.currentTarget;
    if (preRef.current) {
      preRef.current.scrollTop = scrollTop;
      preRef.current.scrollLeft = scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = scrollTop;
    }
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[var(--color-syntax-background)]">
      {/* Synced monospace line-number gutter */}
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="w-12 shrink-0 overflow-hidden select-none border-r border-[var(--color-border)]/60 py-5 pr-3 text-right font-mono text-[12px] leading-[24px] text-[var(--color-text-disabled)] bw-tabular"
      >
        {Array.from({ length: lineCount }, (_, i) => (
          <div key={i} className="h-[24px]">
            {i + 1}
          </div>
        ))}
      </div>

      {/* Pixel-locked syntax highlight layer + transparent editable textarea */}
      <div className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
        <pre
          ref={preRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 m-0 overflow-hidden py-5 px-5 font-mono text-[13.5px] leading-[24px] tab-[2] text-[var(--color-syntax-variable)]"
        >
          <code className="block font-mono">{highlighted}</code>
        </pre>

        <textarea
          aria-label={ariaLabel}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          disabled={disabled}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
              e.preventDefault();
              onSave?.();
              return;
            }
            if (e.key === 'Tab') {
              e.preventDefault();
              const el = e.currentTarget;
              const start = el.selectionStart;
              const end = el.selectionEnd;
              const next = `${value.slice(0, start)}  ${value.slice(end)}`;
              onChange(next);
              requestAnimationFrame(() => {
                el.selectionStart = el.selectionEnd = start + 2;
              });
            }
          }}
          className="absolute inset-0 w-full h-full m-0 resize-none border-0 outline-none overflow-auto bw-scroll bg-transparent py-5 px-5 font-mono text-[13.5px] leading-[24px] tab-[2] whitespace-pre text-transparent caret-[var(--color-text-primary)] selection:bg-[var(--color-accent-muted)]"
        />
      </div>
    </div>
  );
}
