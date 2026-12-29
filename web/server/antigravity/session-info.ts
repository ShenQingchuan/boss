/**
 * Antigravity session metadata reader:
 * - Title & subagent check via `POST /product.v1.ConversationService/GetConversation`
 * - Latest model & reasoning effort from `transcript.jsonl`
 */
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionInfo } from '@shared/types';
import { appHome, defaultAlive, liveAntigravityHubs } from './hub.ts';
import { listAvailableModels } from './starter.ts';

const SESSION_ID_RE = /^[\w-]{1,128}$/;
const UNSAFE_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g;
const CHUNK_BYTES = 256 * 1024;
const SCAN_MAX_BYTES = 8 * 1024 * 1024;
const APP_TIMEOUT_MS = 2_000;

function plainLine(raw: unknown, max: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.replace(UNSAFE_RE, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

export function splitModelLabel(label: string): { model: string; effort?: string } {
  const m = /^(.+?)\s*\(([^()]{1,24})\)$/.exec(label.trim());
  if (m && /^(minimal|low|medium|high|xhigh|max)$/i.test(m[2]!.trim())) {
    const word = m[2]!.trim();
    return { model: m[1]!.trim(), effort: word[0]!.toUpperCase() + word.slice(1).toLowerCase() };
  }
  return { model: label.trim() };
}

function readLatestModelId(transcriptPath: string): string | undefined {
  let fd: number | null = null;
  try {
    fd = openSync(transcriptPath, 'r');
    let end = statSync(transcriptPath).size;
    const stop = Math.max(0, end - SCAN_MAX_BYTES);
    let carry = Buffer.alloc(0);
    while (end > stop) {
      const start = Math.max(stop, end - CHUNK_BYTES);
      const chunk = Buffer.alloc(end - start);
      readSync(fd, chunk, 0, chunk.length, start);
      const bytes = Buffer.concat([chunk, carry]);
      const cut = start > stop ? bytes.indexOf(10) : -1;
      if (start > stop && cut < 0) {
        carry = bytes;
        end = start;
        continue;
      }
      carry = cut >= 0 ? bytes.subarray(0, cut) : Buffer.alloc(0);
      const lines = bytes.subarray(cut + 1).toString('utf8').split(/\r?\n/).reverse();
      for (const line of lines) {
        if (!line.includes('"PLANNER_RESPONSE"')) continue;
        try {
          const entry = JSON.parse(line) as Record<string, unknown>;
          if (entry.type === 'PLANNER_RESPONSE' && typeof entry.model === 'string' && entry.model) {
            return entry.model;
          }
        } catch {
          continue;
        }
      }
      end = start;
    }
    return undefined;
  } catch {
    return undefined;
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

async function fetchConversation(
  session: string,
  options: { home?: string; fetch?: typeof fetch; alive?: (pid: number) => boolean; timeoutMs?: number },
): Promise<Record<string, unknown> | null> {
  const hubs = liveAntigravityHubs(options.home ?? appHome(), options.alive ?? defaultAlive);
  for (const hub of hubs) {
    try {
      const res = await (options.fetch ?? fetch)(
        `http://127.0.0.1:${hub.httpPort}/product.v1.ConversationService/GetConversation`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'connect-protocol-version': '1',
            'x-antigravity-csrf-token': hub.csrfToken,
          },
          body: JSON.stringify({ conversationId: session }),
          redirect: 'error',
          signal: AbortSignal.timeout(options.timeoutMs ?? APP_TIMEOUT_MS),
        },
      );
      if (!res.ok) continue;
      const body = await res.json();
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        return body as Record<string, unknown>;
      }
    } catch {
      continue;
    }
  }
  return null;
}

export async function isAntigravitySubagent(
  session: string,
  options: { home?: string; fetch?: typeof fetch; alive?: (pid: number) => boolean } = {},
): Promise<boolean | null> {
  if (!SESSION_ID_RE.test(session)) return null;
  const conv = await fetchConversation(session, { ...options, timeoutMs: 500 });
  if (!conv) return null;
  const meta = conv.metadata as Record<string, unknown> | undefined;
  return typeof meta?.parentConversationId === 'string' && meta.parentConversationId.length > 0;
}

export async function getAntigravitySessionInfo(
  session: string,
  options: { home?: string; fetch?: typeof fetch; alive?: (pid: number) => boolean } = {},
): Promise<SessionInfo> {
  if (!SESSION_ID_RE.test(session)) return {};
  const home = options.home ?? appHome();
  const transcript = join(home, '.gemini', 'antigravity', 'brain', session, '.system_generated', 'logs', 'transcript.jsonl');
  const modelId = readLatestModelId(transcript);
  const [conv, models] = await Promise.all([
    fetchConversation(session, options),
    modelId ? listAvailableModels(options).catch(() => []) : Promise.resolve([]),
  ]);
  const annotations = conv?.annotations as Record<string, unknown> | undefined;
  const state = conv?.state as Record<string, unknown> | undefined;
  const title = plainLine(annotations?.title, 120) ?? plainLine(state?.summary, 60);
  const label = modelId ? models.find((m) => m.id === modelId)?.label : undefined;
  const named: { model?: string; effort?: string } = label ? splitModelLabel(label) : modelId ? { model: modelId } : {};
  return {
    ...(title ? { title } : {}),
    ...(named.model ? { model: named.model } : {}),
    ...(named.effort ? { effort: named.effort } : {}),
  };
}
