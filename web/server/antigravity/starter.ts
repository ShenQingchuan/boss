/**
 * Antigravity session starter (`agentapi new-conversation`) and model list RPC
 * (`exa.language_server_pb.LanguageServerService/GetAvailableModels`).
 */
import { execFile } from 'node:child_process';
import {
  SAFE_SESSION_ID,
  appHome,
  defaultAlive,
  findAgentApi,
  hubEnv,
  liveAntigravityHubs,
} from './hub.ts';

export interface ModelChoice {
  id: string;
  label: string;
}

const FALLBACK_MODELS: ModelChoice[] = [
  { id: 'flash_lite', label: 'Flash Lite' },
  { id: 'flash', label: 'Flash' },
  { id: 'pro', label: 'Pro' },
];

const MODEL_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const MODELS_TTL_MS = 60_000;
const MODELS_TIMEOUT_MS = 3_000;
const START_TIMEOUT_MS = 20_000;

let cachedModels: { at: number; models: ModelChoice[] } | null = null;

function pathValues(root: unknown, path: string, id?: string): unknown[] {
  let at: unknown[] = [root];
  for (const field of path.split('.')) {
    const name = field === '${id}' ? id : field;
    const next: unknown[] = [];
    for (const value of at) {
      if (!value || typeof value !== 'object') continue;
      if (field === '*') {
        next.push(...(Array.isArray(value) ? value : Object.values(value)));
      } else if (name !== undefined && !Array.isArray(value) && Object.hasOwn(value, name)) {
        next.push((value as Record<string, unknown>)[name]);
      }
    }
    at = next.slice(0, 10_000);
  }
  return at;
}

export function extractModelsFromResponse(payload: unknown): ModelChoice[] {
  const models: ModelChoice[] = [];
  const ids = pathValues(payload, 'response.agentModelSorts.*.groups.*.modelIds.*');
  for (const id of ids) {
    if (typeof id !== 'string' || !MODEL_ID_RE.test(id) || models.some((m) => m.id === id)) continue;
    const label = pathValues(payload, 'response.models.${id}.displayName', id)
      .find((v): v is string => typeof v === 'string' && v.trim().length > 0);
    models.push({ id, label: label ? label.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 100) : id });
    if (models.length >= 64) break;
  }
  return models;
}

export async function listAvailableModels(options: {
  home?: string;
  alive?: (pid: number) => boolean;
  fetch?: typeof fetch;
  now?: () => number;
} = {}): Promise<ModelChoice[]> {
  const now = (options.now ?? Date.now)();
  if (cachedModels && now - cachedModels.at < MODELS_TTL_MS && !options.fetch) {
    return cachedModels.models;
  }
  const hubs = liveAntigravityHubs(options.home ?? appHome(), options.alive ?? defaultAlive);
  for (const hub of hubs) {
    try {
      const res = await (options.fetch ?? fetch)(
        `http://127.0.0.1:${hub.httpPort}/exa.language_server_pb.LanguageServerService/GetAvailableModels`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-codeium-csrf-token': hub.csrfToken,
          },
          body: '{}',
          redirect: 'error',
          signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
        },
      );
      if (!res.ok) continue;
      const models = extractModelsFromResponse(await res.json());
      if (models.length) {
        if (!options.fetch) cachedModels = { at: now, models };
        return models;
      }
    } catch {
      continue;
    }
  }
  return FALLBACK_MODELS;
}

export type StartResult =
  | { started: true; session: string | null }
  | { started: false; reason: 'unavailable' | 'failed'; message: string };

export function parseStartedSessionId(stdout: string): string | null {
  try {
    const parsed = JSON.parse(stdout) as Record<string, unknown>;
    const resp = parsed.response;
    if (!resp || typeof resp !== 'object') return null;
    const nc = (resp as Record<string, unknown>).newConversation;
    if (!nc || typeof nc !== 'object') return null;
    const id = (nc as Record<string, unknown>).conversationId;
    return typeof id === 'string' && SAFE_SESSION_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

export async function startNewConversation(input: {
  text: string;
  title?: string;
  model?: string;
  home?: string;
  alive?: (pid: number) => boolean;
}): Promise<StartResult> {
  const home = input.home ?? appHome();
  const hubs = liveAntigravityHubs(home, input.alive ?? defaultAlive);
  if (!hubs.length) {
    return { started: false, reason: 'unavailable', message: 'Antigravity hub is not running' };
  }
  const api = findAgentApi(home);
  if (!api) {
    return { started: false, reason: 'unavailable', message: 'agentapi binary not found' };
  }
  const args = [...api.prefixArgs, 'new-conversation'];
  if (input.model && MODEL_ID_RE.test(input.model)) args.push(`--model=${input.model}`);
  if (input.title?.trim()) {
    const cleanTitle = input.title.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 120);
    if (cleanTitle && !cleanTitle.startsWith('-')) args.push(`--title=${cleanTitle}`);
  }
  args.push('--', input.text);

  let lastError = 'unknown error';
  for (const hub of hubs) {
    const result = await new Promise<{ stdout: string } | { error: string }>((resolve) => {
      execFile(
        api.command,
        args,
        { env: hubEnv(hub), timeout: START_TIMEOUT_MS, windowsHide: true, shell: false, maxBuffer: 1024 * 1024 },
        (err, stdout, stderr) => {
          if (!err) return resolve({ stdout: String(stdout) });
          resolve({ error: String(stderr || stdout || err.message).trim().slice(0, 300) });
        },
      );
    });
    if ('stdout' in result) {
      return { started: true, session: parseStartedSessionId(result.stdout) };
    }
    lastError = result.error;
  }
  return { started: false, reason: 'failed', message: lastError };
}
