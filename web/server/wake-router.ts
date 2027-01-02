/**
 * WakeRouter: formats comment / Ask requests, rate-limits & deduplicates nudges,
 * writes entries into the per-session JSONL Inbox, and wakes Antigravity sessions.
 */
import type { ArtifactSummary, CommentThread, SessionRef } from '@shared/types';
import { COMMENT_HEADER, REQUEST_HEADER } from './antigravity/hooks.ts';
import { nudgeSession, type NudgeOptions } from './antigravity/nudge.ts';
import { SessionInbox, UNOWNED_KEY, sessionKeyOf } from './inbox.ts';
import { readOwnerSession } from './comments.ts';

const NUDGE_REPEAT_MS = 5 * 60_000;
const WAKE_PER_MINUTE = 12;

export interface WakeEventInput {
  workspaceId: string;
  artifact: ArtifactSummary;
  thread?: CommentThread;
  text: string;
  kind: 'comment' | 'ask';
  targetSession?: SessionRef;
}

export class WakeRouter {
  private lastNudgedAt = new Map<string, number>();
  private recentWakes: number[] = [];
  private lastReplies = new Map<string, { text: string; at: string }>();

  readonly inbox: SessionInbox;
  private readonly log: (line: string) => void;
  private readonly nudgeOpts: NudgeOptions;

  constructor(
    inbox: SessionInbox,
    log: (line: string) => void = () => undefined,
    nudgeOpts: NudgeOptions = {},
  ) {
    this.inbox = inbox;
    this.log = log;
    this.nudgeOpts = nudgeOpts;
  }

  recordReply(sessionKey: string, text: string): void {
    this.lastReplies.set(sessionKey, { text, at: new Date().toISOString() });
  }

  getLastReply(sessionKey: string): { text: string; at: string } | undefined {
    return this.lastReplies.get(sessionKey);
  }

  private checkRateLimit(): boolean {
    const now = Date.now();
    this.recentWakes = this.recentWakes.filter((ts) => now - ts < 60_000);
    if (this.recentWakes.length >= WAKE_PER_MINUTE) return false;
    this.recentWakes.push(now);
    return true;
  }

  formatWakePrompt(input: WakeEventInput): string {
    const header = input.kind === 'comment' ? COMMENT_HEADER : REQUEST_HEADER;
    const lines = [
      header,
      `Artifact: ${input.artifact.title} (${input.artifact.type})`,
      `Artifact ID: ${input.artifact.id}`,
      `Path: ${input.artifact.relPath}`,
    ];
    if (input.thread) {
      lines.push(`Thread ID: ${input.thread.id}`);
      if (input.thread.anchor?.selector) lines.push(`Selector: ${input.thread.anchor.selector}`);
      if (input.thread.anchor?.label) lines.push(`Selection: ${input.thread.anchor.label}`);
    }
    lines.push('', input.text.trim(), '');
    if (input.thread) {
      lines.push(
        `Reply via ArtifactComments {action: "reply", artifactId: "${input.artifact.id}", commentId: "${input.thread.id}", text: "..."} when done.`,
      );
    }
    return lines.join('\n');
  }

  async wake(input: WakeEventInput): Promise<{ queued: boolean; nudged: boolean; sessionKey: string }> {
    const owner = input.targetSession ?? readOwnerSession(input.artifact.root);
    const sessionKey = owner?.session ? sessionKeyOf(owner.harness, owner.session) : UNOWNED_KEY;
    const prompt = this.formatWakePrompt(input);

    if (!this.checkRateLimit()) {
      this.log(`wake rate limit hit for ${input.artifact.id}; still queueing`);
    }
    this.inbox.enqueue(sessionKey, prompt, {
      artifactId: input.artifact.id,
      workspaceId: input.workspaceId,
    });

    let nudged = false;
    if (owner?.session) {
      const now = Date.now();
      const last = this.lastNudgedAt.get(sessionKey) ?? 0;
      if (now - last >= NUDGE_REPEAT_MS) {
        this.lastNudgedAt.set(sessionKey, now);
        nudged = await nudgeSession(owner, input.artifact.id, {
          ...this.nudgeOpts,
          log: this.log,
        });
      }
    }
    return { queued: true, nudged, sessionKey };
  }
}
