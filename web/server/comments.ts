/**
 * Comment threads and owner session storage inside each artifact folder:
 *   - `<artifactRoot>/comments.json`
 *   - `<artifactRoot>/_agent/owner.json`
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ArtifactSummary,
  CommentMessage,
  CommentStatus,
  CommentThread,
  SessionRef,
} from '@shared/types';
import { HttpError, isoNow, readJsonSafe, shortId, writeJsonAtomic } from './util.ts';

function commentsPath(artifactRoot: string): string {
  return join(artifactRoot, 'comments.json');
}

function ownerPath(artifactRoot: string): string {
  return join(artifactRoot, '_agent', 'owner.json');
}

export function readThreads(artifactRoot: string): CommentThread[] {
  const raw = readJsonSafe<unknown>(commentsPath(artifactRoot), []);
  return Array.isArray(raw) ? (raw as CommentThread[]) : [];
}

function writeThreads(artifactRoot: string, threads: CommentThread[]): void {
  writeJsonAtomic(commentsPath(artifactRoot), threads);
}

export function readOwnerSession(artifactRoot: string): SessionRef | undefined {
  const raw = readJsonSafe<Partial<SessionRef> | null>(ownerPath(artifactRoot), null);
  if (raw && raw.harness === 'antigravity' && typeof raw.session === 'string' && raw.session) {
    return {
      harness: 'antigravity',
      session: raw.session,
      workspace: typeof raw.workspace === 'string' ? raw.workspace : undefined,
    };
  }
  return undefined;
}

export function writeOwnerSession(artifactRoot: string, ref: SessionRef): void {
  writeJsonAtomic(ownerPath(artifactRoot), ref);
}

export function createCommentThread(
  artifact: ArtifactSummary,
  input: {
    text: string;
    author?: 'user' | 'agent';
    anchor?: CommentThread['anchor'];
    sendToAgent?: boolean;
    attachments?: string[];
  },
): CommentThread {
  const text = input.text?.trim();
  if (!text) throw new HttpError(422, 'Comment text is required', 'invalid_comment');
  const now = isoNow();
  const message: CommentMessage = {
    id: shortId('msg'),
    author: input.author === 'agent' ? 'agent' : 'user',
    text,
    createdAt: now,
    attachments: input.attachments?.length ? input.attachments : undefined,
  };
  const thread: CommentThread = {
    id: shortId('cmt'),
    artifactId: artifact.id,
    status: 'open',
    anchor: input.anchor,
    messages: [message],
    sentToAgent: !!input.sendToAgent,
    sentAt: input.sendToAgent ? now : undefined,
    createdAt: now,
    updatedAt: now,
  };
  const threads = readThreads(artifact.root);
  threads.push(thread);
  writeThreads(artifact.root, threads);
  return thread;
}

export function patchCommentThread(
  artifactRoot: string,
  commentId: string,
  patch: {
    replyText?: string;
    replyAuthor?: 'user' | 'agent';
    status?: CommentStatus;
    sendToAgent?: boolean;
  },
): CommentThread {
  const threads = readThreads(artifactRoot);
  const idx = threads.findIndex((t) => t.id === commentId);
  if (idx < 0) throw new HttpError(404, `Comment thread not found: ${commentId}`, 'comment_not_found');
  const thread = { ...threads[idx]! };
  const now = isoNow();
  if (patch.replyText?.trim()) {
    thread.messages = [
      ...thread.messages,
      {
        id: shortId('msg'),
        author: patch.replyAuthor === 'agent' ? 'agent' : 'user',
        text: patch.replyText.trim(),
        createdAt: now,
      },
    ];
  }
  if (patch.status === 'open' || patch.status === 'resolved') {
    thread.status = patch.status;
  }
  if (patch.sendToAgent) {
    thread.sentToAgent = true;
    thread.sentAt = now;
  }
  thread.updatedAt = now;
  threads[idx] = thread;
  writeThreads(artifactRoot, threads);
  return thread;
}

export function findThreadById(
  artifacts: ArtifactSummary[],
  commentId: string,
): { artifact: ArtifactSummary; thread: CommentThread } | null {
  for (const artifact of artifacts) {
    if (!existsSync(commentsPath(artifact.root))) continue;
    const threads = readThreads(artifact.root);
    const thread = threads.find((t) => t.id === commentId);
    if (thread) return { artifact, thread };
  }
  return null;
}

export function deleteCommentThread(artifactRoot: string, commentId: string): boolean {
  const threads = readThreads(artifactRoot);
  const next = threads.filter((t) => t.id !== commentId);
  if (next.length === threads.length) return false;
  writeThreads(artifactRoot, next);
  return true;
}
