/**
 * Antigravity hook dialect (`SessionStart`, `PreInvocation`, `Stop`) and
 * `transcript.jsonl` reply extractor.
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import type { AntigravityHookEvent } from '@shared/types';

export type HookInput = Record<string, unknown>;

export const HOOK_REPLY_MAX_BYTES = 16 * 1024;
const TRANSCRIPT_TAIL_BYTES = 256 * 1024;
const UNSAFE_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;

export const COMMENT_HEADER = 'Boss Artifacts: comment feedback';
export const REQUEST_HEADER = 'Boss Artifacts: request';

const SESSION_FIELDS = ['conversationId', 'conversation_id', 'sessionId', 'session_id'] as const;
const DIRECT_REPLY_FIELDS = [
  'last_assistant_message',
  'lastAssistantMessage',
  'assistant_message',
  'assistantMessage',
  'response',
] as const;

export function mapAntigravityEvent(event: string): AntigravityHookEvent | 'UserPromptSubmit' {
  if (event === 'PreInvocation') return 'UserPromptSubmit';
  if (event === 'SessionStart') return 'SessionStart';
  if (event === 'Stop') return 'Stop';
  return 'UserPromptSubmit';
}

export function extractHookSession(input: HookInput): string | null {
  for (const field of SESSION_FIELDS) {
    const v = input[field];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

export function extractHookWorkspacePaths(input: HookInput): string[] {
  const out: string[] = [];
  for (const field of ['workspacePaths', 'workspace_paths', 'workspace_roots'] as const) {
    const list = input[field];
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      if (typeof p === 'string' && p.trim() && !out.includes(p.trim())) out.push(p.trim());
    }
  }
  return out;
}

export function extractHookWorkspace(input: HookInput): string | null {
  if (typeof input.cwd === 'string' && input.cwd.trim()) return input.cwd.trim();
  const roots = extractHookWorkspacePaths(input);
  return roots[0] ?? null;
}

/**
 * Formats response JSON in the Antigravity hook dialect:
 * - `SessionStart` / `PreInvocation`: `{ injectSteps: [{ systemMessage: { systemMessage: text } }] }`
 * - `Stop`: `{ decision: "continue", reason: text }`
 */
export function formatAntigravityHookAnswer(event: string, text: string): Record<string, unknown> {
  if (!text.trim()) return {};
  if (event === 'Stop') {
    return { decision: 'continue', reason: text };
  }
  return {
    injectSteps: [{ systemMessage: { systemMessage: text } }],
  };
}

export function cleanReplyText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/\r\n?/g, '\n').replace(UNSAFE_CONTROLS, '').trim();
  if (!text) return null;
  if (Buffer.byteLength(text, 'utf8') <= HOOK_REPLY_MAX_BYTES) return text;
  const limit = HOOK_REPLY_MAX_BYTES - Buffer.byteLength('…', 'utf8');
  const chars = [...text];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (Buffer.byteLength(chars.slice(0, mid).join(''), 'utf8') <= limit) lo = mid;
    else hi = mid - 1;
  }
  const clamped = chars.slice(0, lo).join('').trimEnd();
  return clamped ? `${clamped}…` : null;
}

function readTailLines(filePath: string, maxBytes = TRANSCRIPT_TAIL_BYTES): string[] {
  let fd: number | null = null;
  try {
    fd = openSync(filePath, 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size <= 0) return [];
    const length = Math.min(stat.size, maxBytes);
    const offset = stat.size - length;
    const buf = Buffer.allocUnsafe(length);
    const bytesRead = readSync(fd, buf, 0, length, offset);
    if (bytesRead <= 0) return [];
    let chunk = buf.subarray(0, bytesRead).toString('utf8');
    if (offset > 0) {
      const nl = chunk.indexOf('\n');
      if (nl < 0) return [];
      chunk = chunk.slice(nl + 1);
    }
    return chunk.split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function isTurnBoundary(entry: Record<string, unknown>): boolean {
  if (entry.source === 'USER') return true;
  if ((entry.source === 'SYSTEM_SDK' || entry.source === 'SYSTEM') && typeof entry.content === 'string') {
    if (
      entry.content.includes(COMMENT_HEADER) ||
      entry.content.includes(REQUEST_HEADER) ||
      entry.content.includes('Open Artifacts: the person sent comments or requests') ||
      entry.content.includes('Boss Artifacts: the person sent comments or requests')
    ) {
      return true;
    }
  }
  return false;
}

export function extractReplyFromTranscript(filePath: string): string | null {
  const lines = readTailLines(filePath);
  if (!lines.length) return null;
  let fallback: string | null = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let entry: unknown;
    try {
      entry = JSON.parse(lines[i]!);
    } catch {
      continue;
    }
    if (!isRecord(entry)) continue;
    if (entry.source === 'MODEL' && entry.type === 'PLANNER_RESPONSE') {
      const text = cleanReplyText(entry.content);
      if (text) {
        const hasTools = Array.isArray(entry.tool_calls) && entry.tool_calls.length > 0;
        if (!hasTools) return text;
        fallback ??= text;
      }
      continue;
    }
    if (isTurnBoundary(entry)) break;
  }
  return fallback;
}

export function extractHookReply(input: HookInput): string | null {
  if (!isRecord(input)) return null;
  const reason =
    typeof input.terminationReason === 'string'
      ? input.terminationReason
      : typeof input.reason === 'string'
        ? input.reason
        : '';
  if (reason === 'USER_CANCELED' || reason === 'cancelled' || reason === 'canceled' || reason === 'shutdown') {
    return null;
  }
  for (const field of DIRECT_REPLY_FIELDS) {
    const direct = cleanReplyText(input[field]);
    if (direct) return direct;
  }
  const transcript =
    typeof input.transcriptPath === 'string'
      ? input.transcriptPath
      : typeof input.transcript_path === 'string'
        ? input.transcript_path
        : '';
  if (transcript) return extractReplyFromTranscript(transcript);
  return null;
}
