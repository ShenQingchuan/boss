/**
 * Shadow Bridge between real Git-friendly Markdown files (`.agents/specs/...` and `.agents/engineering/...`)
 * and Studio's live `docs` artifact engine (`doc/doc.json` + `doc/tabs/<tab>.json`).
 *
 * Source of truth on disk is ALWAYS the project's `.md` file (with its YAML frontmatter preserved).
 * Shadow doc folders live strictly under `<bossRoot>/.local/boss-web/doc-bridges/<hash>/` so the
 * user's repository never sees `doc.json` noise.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  blocksToMarkdown,
  committed,
  docFromDisk,
  docToDisk,
  newBlock,
  parseMarkdown,
  type DiskDoc,
  type IdSource,
} from '../../studio/packages/docs-core/src/index.ts';
import type { ArtifactSummary, WorkspaceRecord } from '@shared/types';
import { studioArtifactId, type OpenedArtifactPage, type TypeServerSupervisor } from './type-servers.ts';
import type { WorkspaceEventsHub } from './sse.ts';
import {
  isoDate,
  isoNow,
  parseFrontmatter,
  readJsonSafe,
  slugify,
  stringifyFrontmatter,
  writeFileAtomic,
  writeJsonAtomic,
} from './util.ts';

export type BridgedDocKind = 'spec' | 'engineering';

export interface OpenBridgedDocInput {
  ws: WorkspaceRecord;
  kind: BridgedDocKind;
  /** Spec name or Engineering unit name */
  entityName: string;
  /** Repo-relative path like `.agents/specs/foo/README.md` */
  relPath: string;
  /** Absolute path to the real `.md` file */
  absPath: string;
  title: string;
  viewerUrl: string;
  shellOrigin: string;
  lang?: string;
}

export interface BridgedDocRecord {
  studioId: string;
  workspaceId: string;
  kind: BridgedDocKind;
  entityName: string;
  relPath: string;
  absPath: string;
  bridgeDir: string;
  primaryTabId: string;
  lastSyncedBodyHash: string;
  lastWrittenFullHash: string;
}

interface BridgeMetaFile {
  workspaceId: string;
  kind: BridgedDocKind;
  entityName: string;
  relPath: string;
  absPath: string;
  primaryTabId: string;
  lastSyncedBodyHash: string;
}

interface DocManifestDisk {
  format: string;
  version: number;
  id: string;
  name: string;
  created: string;
  updated: string;
  head: number;
  tabs: Record<string, { name: string; order: string; node: string }>;
  enums: Record<string, unknown>;
  display?: Record<string, unknown>;
}

interface SessionsDisk {
  sessions: Record<string, { next: number; kind: string; created: string }>;
  cli: string;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function docShortId(): string {
  const hex = randomBytes(6).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8)}`;
}

function docSessionId(): string {
  const bytes = randomBytes(11);
  return Array.from(bytes, (byte, at) => (at === 0 ? 10 + (byte % 26) : byte % 36).toString(36)).join('');
}

function normalizeMdBody(body: string): string {
  return body.replace(/\r\n/g, '\n').trimEnd();
}

function makeIdSource(sessId: string, startNext: number): { ids: IdSource; next: () => number } {
  let cursor = startNext;
  return {
    ids: {
      take() {
        const id = `${sessId}.${cursor}`;
        cursor += 1;
        return id;
      },
    },
    next: () => cursor,
  };
}

function markdownToBlocks(markdown: string, ids: IdSource) {
  const cleaned = markdown.replace(/\r\n/g, '\n');
  const parsed = parseMarkdown(cleaned, ids, {}, { lenient: true, keepDollars: false });
  if (parsed.length === 0) {
    return [newBlock('paragraph', ids.take())];
  }
  return parsed;
}

function readFirstTabId(manifest: DocManifestDisk): string | null {
  const entries = Object.entries(manifest.tabs ?? {});
  if (entries.length === 0) return null;
  entries.sort((a, b) => (a[1]?.order ?? '').localeCompare(b[1]?.order ?? ''));
  return entries[0]![0];
}

export class DocBridgeManager {
  private readonly byStudioId = new Map<string, BridgedDocRecord>();
  private readonly bySourcePath = new Map<string, BridgedDocRecord>();
  private readonly bridgeBaseDir: string;
  private readonly studio: TypeServerSupervisor;
  private readonly events: WorkspaceEventsHub;
  private readonly log: (line: string) => void;

  constructor(
    bossRoot: string,
    studio: TypeServerSupervisor,
    events: WorkspaceEventsHub,
    log: (line: string) => void = () => undefined,
  ) {
    this.bridgeBaseDir = join(bossRoot, '.local', 'boss-web', 'doc-bridges');
    this.studio = studio;
    this.events = events;
    this.log = log;
  }

  private bridgeDirFor(absPath: string): string {
    const key = sha256(absPath).slice(0, 20);
    return join(this.bridgeBaseDir, key);
  }

  private ensureBridgeInitialized(input: OpenBridgedDocInput): BridgedDocRecord {
    const raw = existsSync(input.absPath) ? readFileSync(input.absPath, 'utf8') : '';
    const { body } = parseFrontmatter(raw);
    const normBody = normalizeMdBody(body);
    const bodyHash = sha256(normBody);
    const fullHash = sha256(raw);

    const bridgeDir = this.bridgeDirFor(input.absPath);
    const docDir = join(bridgeDir, 'doc');
    const tabsDir = join(docDir, 'tabs');
    const manifestPath = join(docDir, 'doc.json');
    const sessionsPath = join(docDir, '.sessions.json');
    const metaPath = join(bridgeDir, '.bridge-meta.json');
    const studioId = studioArtifactId(bridgeDir);

    const existingMeta = readJsonSafe<BridgeMetaFile | null>(metaPath, null);
    const hasManifest = existsSync(manifestPath);

    let primaryTabId = existingMeta?.primaryTabId ?? '';

    if (!hasManifest) {
      const now = isoNow();
      const sess = docSessionId();
      primaryTabId = docShortId();
      mkdirSync(tabsDir, { recursive: true });
      mkdirSync(join(bridgeDir, '_blobs'), { recursive: true });
      mkdirSync(join(bridgeDir, 'history'), { recursive: true });
      mkdirSync(join(bridgeDir, '_agent'), { recursive: true });

      const { ids, next } = makeIdSource(sess, 0);
      const blocks = markdownToBlocks(normBody, ids);
      const diskDoc = docToDisk({ rev: 1, blocks });

      const manifest: DocManifestDisk = {
        format: 'open-artifacts-docs',
        version: 1,
        id: randomUUID(),
        name: input.title,
        created: now,
        updated: now,
        head: 1,
        tabs: {
          [primaryTabId]: {
            name: basename(input.absPath),
            order: 'V',
            node: docShortId(),
          },
        },
        enums: {},
        display: {
          tabsLocation: 'hidden',
        },
      };

      writeJsonAtomic(join(bridgeDir, '.artifact.json'), {
        type: 'docs',
        title: input.title,
        createdAt: now,
        updatedAt: now,
      });
      if (!existsSync(join(bridgeDir, 'comments.json'))) {
        writeJsonAtomic(join(bridgeDir, 'comments.json'), []);
      }
      writeJsonAtomic(manifestPath, manifest);
      writeJsonAtomic(join(tabsDir, `${primaryTabId}.json`), diskDoc);
      writeJsonAtomic(sessionsPath, {
        sessions: { [sess]: { next: Math.max(1, next()), kind: 'cli', created: now } },
        cli: sess,
      } satisfies SessionsDisk);
    } else {
      const manifest = readJsonSafe<DocManifestDisk | null>(manifestPath, null);
      if (manifest) {
        if (!primaryTabId || !manifest.tabs[primaryTabId]) {
          primaryTabId = readFirstTabId(manifest) ?? docShortId();
        }
        const needResync =
          !existingMeta ||
          existingMeta.lastSyncedBodyHash !== bodyHash ||
          manifest.name !== input.title;
        if (needResync) {
          this.writeMarkdownIntoBridge(bridgeDir, primaryTabId, normBody, input.title);
        }
      }
    }

    const record: BridgedDocRecord = {
      studioId,
      workspaceId: input.ws.id,
      kind: input.kind,
      entityName: input.entityName,
      relPath: input.relPath,
      absPath: input.absPath,
      bridgeDir,
      primaryTabId,
      lastSyncedBodyHash: bodyHash,
      lastWrittenFullHash: fullHash,
    };

    writeJsonAtomic(metaPath, {
      workspaceId: record.workspaceId,
      kind: record.kind,
      entityName: record.entityName,
      relPath: record.relPath,
      absPath: record.absPath,
      primaryTabId: record.primaryTabId,
      lastSyncedBodyHash: record.lastSyncedBodyHash,
    } satisfies BridgeMetaFile);

    this.byStudioId.set(studioId, record);
    this.bySourcePath.set(input.absPath, record);
    return record;
  }

  private writeMarkdownIntoBridge(
    bridgeDir: string,
    tabId: string,
    normBody: string,
    title?: string,
  ): void {
    const docDir = join(bridgeDir, 'doc');
    const manifestPath = join(docDir, 'doc.json');
    const sessionsPath = join(docDir, '.sessions.json');
    const tabPath = join(docDir, 'tabs', `${tabId}.json`);

    const manifest = readJsonSafe<DocManifestDisk | null>(manifestPath, null);
    if (!manifest) return;

    const now = isoNow();
    const sessionsData = readJsonSafe<SessionsDisk>(sessionsPath, {
      sessions: {},
      cli: '',
    });
    let sess = sessionsData.cli;
    if (!sess || !sessionsData.sessions[sess]) {
      sess = docSessionId();
      sessionsData.cli = sess;
      sessionsData.sessions[sess] = { next: 0, kind: 'cli', created: now };
    }

    const prevTab = readJsonSafe<DiskDoc | null>(tabPath, null);
    const nextRev = (prevTab?.rev ?? 0) + 1;
    const { ids, next } = makeIdSource(sess, sessionsData.sessions[sess]!.next);
    const blocks = markdownToBlocks(normBody, ids);
    const nextDisk = docToDisk({ rev: nextRev, blocks });

    sessionsData.sessions[sess]!.next = Math.max(sessionsData.sessions[sess]!.next + 1, next());
    manifest.head = (manifest.head ?? 1) + 1;
    manifest.updated = now;
    if (title && title.trim()) {
      manifest.name = title.trim();
    }

    writeJsonAtomic(tabPath, nextDisk);
    writeJsonAtomic(sessionsPath, sessionsData);
    writeJsonAtomic(manifestPath, manifest);
  }

  async openMarkdownDoc(
    input: OpenBridgedDocInput,
  ): Promise<OpenedArtifactPage & { studioId: string; relPath: string }> {
    const record = this.ensureBridgeInitialized(input);
    const slug = slugify(`${input.entityName}-${basename(input.absPath, '.md')}`, 48, 'doc');
    const synthetic: ArtifactSummary = {
      id: `${input.kind}-doc:${input.entityName}:${basename(input.absPath)}`,
      scope: input.kind === 'spec' ? 'spec' : 'project',
      specName: input.kind === 'spec' ? input.entityName : undefined,
      slug,
      type: 'docs',
      title: input.title,
      relPath: input.relPath,
      root: record.bridgeDir,
      updatedAt: isoNow(),
      commentCount: 0,
      openCommentCount: 0,
      hasEntry: true,
    };

    const opened = await this.studio.openArtifact(synthetic, {
      viewerUrl: input.viewerUrl,
      shellOrigin: input.shellOrigin,
      lang: input.lang,
      workspaceId: input.ws.id,
    });

    return {
      ...opened,
      studioId: record.studioId,
      relPath: record.relPath,
    };
  }

  lookupByStudioId(studioId: string): BridgedDocRecord | undefined {
    return this.byStudioId.get(studioId);
  }

  /**
   * Flushes edits made inside Studio's `docs-editor` back to the real Markdown file on disk,
   * preserving any existing YAML frontmatter verbatim (and bumping `updated` for specs).
   */
  syncBridgeToMarkdown(studioId: string): boolean {
    const record = this.byStudioId.get(studioId);
    if (!record) return false;
    if (!existsSync(dirname(record.absPath))) return false;

    const docDir = join(record.bridgeDir, 'doc');
    const manifest = readJsonSafe<DocManifestDisk | null>(join(docDir, 'doc.json'), null);
    if (!manifest) return false;

    const tabId =
      record.primaryTabId && manifest.tabs[record.primaryTabId]
        ? record.primaryTabId
        : readFirstTabId(manifest);
    if (!tabId) return false;

    const diskDoc = readJsonSafe<DiskDoc | null>(join(docDir, 'tabs', `${tabId}.json`), null);
    if (!diskDoc) return false;

    let nextBody: string;
    try {
      const state = committed(docFromDisk(diskDoc));
      nextBody = normalizeMdBody(blocksToMarkdown(state.blocks));
    } catch (err) {
      this.log(`doc-bridge export failed for ${record.relPath}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }

    const nextBodyHash = sha256(nextBody);
    if (nextBodyHash === record.lastSyncedBodyHash) {
      return false;
    }

    const currentRaw = existsSync(record.absPath) ? readFileSync(record.absPath, 'utf8') : '';
    const { hasFrontmatter, data } = parseFrontmatter(currentRaw);

    let fullContent: string;
    if (hasFrontmatter) {
      const nextFm: Record<string, unknown> = { ...data };
      if (record.kind === 'spec' || 'updated' in nextFm) {
        nextFm.updated = isoDate();
      }
      fullContent = stringifyFrontmatter(nextFm, nextBody);
    } else {
      fullContent = `${nextBody}\n`;
    }

    record.lastSyncedBodyHash = nextBodyHash;
    record.lastWrittenFullHash = sha256(fullContent);
    writeFileAtomic(record.absPath, fullContent);

    writeJsonAtomic(join(record.bridgeDir, '.bridge-meta.json'), {
      workspaceId: record.workspaceId,
      kind: record.kind,
      entityName: record.entityName,
      relPath: record.relPath,
      absPath: record.absPath,
      primaryTabId: tabId,
      lastSyncedBodyHash: record.lastSyncedBodyHash,
    } satisfies BridgeMetaFile);

    this.events.emit(
      record.workspaceId,
      record.kind === 'spec' ? 'specs' : 'engineering',
      record.relPath,
      record.entityName,
    );
    return true;
  }

  /**
   * Pushes external `.md` modifications (from Agents, terminal, or raw Markdown source editor)
   * into the live shadow `doc.json` so Studio's `docs-editor` hot-updates in place.
   */
  syncExternalMarkdownIfChanged(absPath: string): boolean {
    const record = this.bySourcePath.get(absPath);
    if (!record || !existsSync(absPath)) return false;

    const raw = readFileSync(absPath, 'utf8');
    const fullHash = sha256(raw);
    if (fullHash === record.lastWrittenFullHash) {
      return false;
    }

    const { body } = parseFrontmatter(raw);
    const normBody = normalizeMdBody(body);
    const bodyHash = sha256(normBody);
    if (bodyHash === record.lastSyncedBodyHash) {
      record.lastWrittenFullHash = fullHash;
      return false;
    }

    this.writeMarkdownIntoBridge(record.bridgeDir, record.primaryTabId, normBody);
    record.lastSyncedBodyHash = bodyHash;
    record.lastWrittenFullHash = fullHash;

    writeJsonAtomic(join(record.bridgeDir, '.bridge-meta.json'), {
      workspaceId: record.workspaceId,
      kind: record.kind,
      entityName: record.entityName,
      relPath: record.relPath,
      absPath: record.absPath,
      primaryTabId: record.primaryTabId,
      lastSyncedBodyHash: record.lastSyncedBodyHash,
    } satisfies BridgeMetaFile);
    return true;
  }
}
