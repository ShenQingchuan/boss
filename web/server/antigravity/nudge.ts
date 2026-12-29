/**
 * Antigravity wake nudge: sends `agentapi send-message <conversationId> <text>`
 * without a shell, pointing at the newest live hub file in `~/.gemini/antigravity/daemon/`.
 */
import { execFile } from 'node:child_process';
import type { SessionRef } from '@shared/types';
import {
  SAFE_SESSION_ID,
  appHome,
  defaultAlive,
  findAgentApi,
  hubEnv,
  liveAntigravityHubs,
} from './hub.ts';

const NUDGE_TIMEOUT_MS = 15_000;

export type NudgeRunner = (
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
) => Promise<Error | null>;

export interface NudgeOptions {
  home?: string;
  alive?: (pid: number) => boolean;
  run?: NudgeRunner;
  log?: (line: string) => void;
  text?: string;
}

const defaultRun: NudgeRunner = (command, args, env) =>
  new Promise((resolve) => {
    execFile(
      command,
      args,
      { env, timeout: NUDGE_TIMEOUT_MS, windowsHide: true, shell: false },
      (error, stdout, stderr) => {
        if (!error) return resolve(null);
        const detail = String(stderr || stdout || '').trim();
        if (detail && !error.message.includes(detail.slice(0, 80))) {
          error.message = `${error.message} (${detail.replace(/\s+/g, ' ').slice(0, 300)})`;
        }
        resolve(error);
      },
    );
  });

export function nudgeText(artifactLabel: string): string {
  return `Boss Artifacts: the person sent comments or requests from ${artifactLabel}. They come with this message or your next Boss Artifacts tool call; handle them (ArtifactComments {action: "read", artifactId: "${artifactLabel}"} shows them too).`;
}

export function isNudgeReady(options: NudgeOptions = {}): boolean {
  const home = options.home ?? appHome();
  const hubs = liveAntigravityHubs(home, options.alive ?? defaultAlive);
  if (!hubs.length) return false;
  return !!findAgentApi(home);
}

export async function nudgeSession(
  ref: SessionRef | undefined,
  artifactLabel: string,
  options: NudgeOptions = {},
): Promise<boolean> {
  if (!ref?.session) return false;
  const log = options.log ?? (() => undefined);
  if (!SAFE_SESSION_ID.test(ref.session)) {
    log(`nudge antigravity:${ref.session}: unsafe session id`);
    return false;
  }
  const home = options.home ?? appHome();
  const hubs = liveAntigravityHubs(home, options.alive ?? defaultAlive);
  if (!hubs.length) {
    log(`nudge antigravity:${ref.session}: no live Antigravity hub found`);
    return false;
  }
  const api = findAgentApi(home);
  if (!api) {
    log(`nudge antigravity:${ref.session}: agentapi binary not found`);
    return false;
  }
  const text = options.text ?? nudgeText(artifactLabel);
  const args = [...api.prefixArgs, 'send-message', ref.session, text];
  let lastError: Error | null = null;
  for (const hub of hubs) {
    lastError = await (options.run ?? defaultRun)(api.command, args, hubEnv(hub));
    if (!lastError) {
      log(`nudge antigravity:${ref.session}: sent via hub port ${hub.httpPort}`);
      return true;
    }
  }
  log(`nudge antigravity:${ref.session}: failed: ${lastError?.message ?? 'unknown'}`);
  return false;
}
