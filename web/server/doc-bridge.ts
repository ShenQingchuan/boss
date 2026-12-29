/**
 * Workspace-Single Multi-Tab Shadow Bridge between real Git-friendly Markdown files
 * (`.agents/specs/...` and `.agents/engineering/...`) and Studio's live `docs` engine.
 *
 * Architecture:
 *  - Each workspace owns ONE persistent shadow `docs` folder under
 *    `<bossRoot>/.local/boss-web/doc-bridges/ws-<workspaceId>/`.
 *  - Every `.md` file in that workspace maps to a deterministic `tabId` inside that
 *    single `doc/doc.json`.
 *  - Switching from Doc A -> brand-new Doc B -> Doc C NEVER spawns a new Studio iframe:
 *    the backend registers `tab_B` in `doc.json` (~2ms) and returns the EXACT SAME
 *    Studio doc URL + `tabId`, so the already-mounted `docs-editor` switches tabs
 *    in-place in ~15ms with zero reload.
 *  - Source of truth on disk is ALWAYS the project's `.md` file (YAML frontmatter preserved).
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
  stringifyFrontmatter,
  writeFileAtomic,
  writeJsonAtomic,
} from './util.ts';

export type BridgedDocKind = 'spec' | 'engineering';

export interface OpenBridgedDocInput {
  ws: WorkspaceRecord;
  kind: BridgedDocKind;
  entityName: string;
  relPath: string;
  absPath: string;
  title: string;
  viewerUrl: string;
  shellOrigin: string;
  lang?: string;
}

export interface BridgedTabEntry {
  tabId: string;
  workspaceId: string;
  kind: BridgedDocKind;
  entityName: string;
  relPath: string;
  absPath: string;
  title: string;
  lastSyncedBodyHash: string;
  lastWrittenFullHash: string;
}

export interface WorkspaceBridgeRecord {
  studioId: string;
  workspaceId: string;
  bridgeDir: string;
  activeTabId: string;
  tabsById: Map<string, BridgedTabEntry>;
}

interface BridgeMetaDisk {
  workspaceId: string;
  activeTabId: string;
  tabs: Record<
    string,
    {
      tabId: string;
      kind: BridgedDocKind;
      entityName: string;
      relPath: string;
      absPath: string;
      title: string;
      lastSyncedBodyHash: string;
    }
  >;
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

function tabIdForPath(absPath: string): string {
  return `t${sha256(absPath).slice(0, 12)}`;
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

function nextTabOrder(tabs: Record<string, { order: string }>): string {
  const count = Object.keys(tabs).length;
  return `V${String(count).padStart(4, '0')}`;
}

export class DocBridgeManager {
  private readonly byStudioId = new Map<string, WorkspaceBridgeRecord>();
  private readonly byWorkspaceId = new Map<string, WorkspaceBridgeRecord>();
  private readonly bySourcePath = new Map<string, { wsBridge: WorkspaceBridgeRecord; tab: BridgedTabEntry }>();
  private readonly openedPages = new Map<string, OpenedArtifactPage>();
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

  private bridgeDirForWorkspace(workspaceId: string): string {
    return join(this.bridgeBaseDir, `ws-${workspaceId}`);
  }

  private persistMeta(wsBridge: WorkspaceBridgeRecord): void {
    const tabs: BridgeMetaDisk['tabs'] = {};
    for (const [id, entry] of wsBridge.tabsById.entries()) {
      tabs[id] = {
        tabId: entry.tabId,
        kind: entry.kind,
        entityName: entry.entityName,
        relPath: entry.relPath,
        absPath: entry.absPath,
        title: entry.title,
        lastSyncedBodyHash: entry.lastSyncedBodyHash,
      };
    }
    writeJsonAtomic(join(wsBridge.bridgeDir, '.bridge-meta.json'), {
      workspaceId: wsBridge.workspaceId,
      activeTabId: wsBridge.activeTabId,
      tabs,
    } satisfies BridgeMetaDisk);
  }

  private ensureWorkspaceBridge(ws: WorkspaceRecord): WorkspaceBridgeRecord {
    const existing = this.byWorkspaceId.get(ws.id);
    if (existing && existsSync(join(existing.bridgeDir, 'doc', 'doc.json'))) {
      return existing;
    }

    const bridgeDir = this.bridgeDirForWorkspace(ws.id);
    const docDir = join(bridgeDir, 'doc');
    const tabsDir = join(docDir, 'tabs');
    const manifestPath = join(docDir, 'doc.json');
    const sessionsPath = join(docDir, '.sessions.json');
    const metaPath = join(bridgeDir, '.bridge-meta.json');
    const studioId = studioArtifactId(bridgeDir);

    mkdirSync(tabsDir, { recursive: true });
    mkdirSync(join(bridgeDir, '_blobs'), { recursive: true });
    mkdirSync(join(bridgeDir, 'history'), { recursive: true });
    mkdirSync(join(bridgeDir, '_agent'), { recursive: true });

    const now = isoNow();
    if (!existsSync(manifestPath)) {
      const sess = docSessionId();
      writeJsonAtomic(join(bridgeDir, '.artifact.json'), {
        type: 'docs',
        title: ws.name,
        createdAt: now,
        updatedAt: now,
      });
      if (!existsSync(join(bridgeDir, 'comments.json'))) {
        writeJsonAtomic(join(bridgeDir, 'comments.json'), []);
      }
      writeJsonAtomic(manifestPath, {
        format: 'open-artifacts-docs',
        version: 1,
        id: randomUUID(),
        name: ws.name,
        created: now,
        updated: now,
        head: 1,
        tabs: {},
        enums: {},
        display: { tabsLocation: 'hidden' },
      } satisfies DocManifestDisk);
      writeJsonAtomic(sessionsPath, {
        sessions: { [sess]: { next: 0, kind: 'cli', created: now } },
        cli: sess,
      } satisfies SessionsDisk);
    }

    const tabsById = new Map<string, BridgedTabEntry>();
    const savedMeta = readJsonSafe<BridgeMetaDisk | null>(metaPath, null);
    if (savedMeta?.tabs) {
      for (const item of Object.values(savedMeta.tabs)) {
        const raw = existsSync(item.absPath) ? readFileSync(item.absPath, 'utf8') : '';
        tabsById.set(item.tabId, {
          tabId: item.tabId,
          workspaceId: ws.id,
          kind: item.kind,
          entityName: item.entityName,
          relPath: item.relPath,
          absPath: item.absPath,
          title: item.title,
          lastSyncedBodyHash: item.lastSyncedBodyHash,
          lastWrittenFullHash: sha256(raw),
        });
      }
    }

    const wsBridge: WorkspaceBridgeRecord = {
      studioId,
      workspaceId: ws.id,
      bridgeDir,
      activeTabId: savedMeta?.activeTabId ?? '',
      tabsById,
    };

    this.byWorkspaceId.set(ws.id, wsBridge);
    this.byStudioId.set(studioId, wsBridge);
    for (const tab of tabsById.values()) {
      this.bySourcePath.set(tab.absPath, { wsBridge, tab });
    }
    return wsBridge;
  }

  private upsertTabInDiskDoc(
    bridgeDir: string,
    tabId: string,
    tabName: string,
    normBody: string,
  ): void {
    const docDir = join(bridgeDir, 'doc');
    const manifestPath = join(docDir, 'doc.json');
    const sessionsPath = join(docDir, '.sessions.json');
    const tabPath = join(docDir, 'tabs', `${tabId}.json`);

    const manifest = readJsonSafe<DocManifestDisk | null>(manifestPath, null);
    if (!manifest) return;

    const now = isoNow();
    const sessionsData = readJsonSafe<SessionsDisk>(sessionsPath, { sessions: {}, cli: '' });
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

    if (!manifest.tabs[tabId]) {
      manifest.tabs[tabId] = {
        name: tabName,
        order: nextTabOrder(manifest.tabs),
        node: docShortId(),
      };
    } else if (manifest.tabs[tabId]!.name !== tabName) {
      manifest.tabs[tabId]!.name = tabName;
    }

    sessionsData.sessions[sess]!.next = Math.max(sessionsData.sessions[sess]!.next + 1, next());
    manifest.head = (manifest.head ?? 1) + 1;
    manifest.updated = now;

    writeJsonAtomic(tabPath, nextDisk);
    writeJsonAtomic(sessionsPath, sessionsData);
    writeJsonAtomic(manifestPath, manifest);
  }

  async openMarkdownDoc(
    input: OpenBridgedDocInput,
  ): Promise<OpenedArtifactPage & { studioId: string; tabId: string; relPath: string }> {
    const wsBridge = this.ensureWorkspaceBridge(input.ws);
    const tabId = tabIdForPath(input.absPath);
    const raw = existsSync(input.absPath) ? readFileSync(input.absPath, 'utf8') : '';
    const { body } = parseFrontmatter(raw);
    const normBody = normalizeMdBody(body);
    const bodyHash = sha256(normBody);
    const fullHash = sha256(raw);

    const existingTab = wsBridge.tabsById.get(tabId);
    const tabFileExists = existsSync(join(wsBridge.bridgeDir, 'doc', 'tabs', `${tabId}.json`));
    const tabLabel = `${input.entityName} / ${basename(input.absPath)}`;

    if (!existingTab || !tabFileExists || existingTab.lastSyncedBodyHash !== bodyHash) {
      this.upsertTabInDiskDoc(wsBridge.bridgeDir, tabId, tabLabel, normBody);
    }

    const entry: BridgedTabEntry = {
      tabId,
      workspaceId: input.ws.id,
      kind: input.kind,
      entityName: input.entityName,
      relPath: input.relPath,
      absPath: input.absPath,
      title: input.title,
      lastSyncedBodyHash: bodyHash,
      lastWrittenFullHash: fullHash,
    };

    wsBridge.tabsById.set(tabId, entry);
    wsBridge.activeTabId = tabId;
    this.bySourcePath.set(input.absPath, { wsBridge, tab: entry });
    this.persistMeta(wsBridge);

    // Reuse the workspace's single Studio `docs` artifact URL so the client NEVER reloads its iframe
    let opened = this.openedPages.get(wsBridge.studioId);
    if (!opened || opened.serverKind === 'static-fallback') {
      const synthetic: ArtifactSummary = {
        id: `workspace-docs:${input.ws.id}`,
        scope: 'project',
        slug: `workspace-docs-${input.ws.id}`,
        type: 'docs',
        title: input.ws.name,
        relPath: input.relPath,
        root: wsBridge.bridgeDir,
        updatedAt: isoNow(),
        commentCount: 0,
        openCommentCount: 0,
        hasEntry: true,
      };
      opened = await this.studio.openArtifact(synthetic, {
        viewerUrl: input.viewerUrl,
        shellOrigin: input.shellOrigin,
        lang: input.lang,
        workspaceId: input.ws.id,
      });
      if (opened.serverKind !== 'static-fallback') {
        this.openedPages.set(wsBridge.studioId, opened);
      }
    }

    return {
      ...opened,
      studioId: wsBridge.studioId,
      tabId,
      relPath: input.relPath,
    };
  }

  lookupByStudioId(studioId: string): WorkspaceBridgeRecord | undefined {
    return this.byStudioId.get(studioId);
  }

  resolveActiveRelPath(studioId: string, preferredTabId?: string): string | null {
    const wsBridge = this.byStudioId.get(studioId);
    if (!wsBridge) return null;
    const tab =
      (preferredTabId ? wsBridge.tabsById.get(preferredTabId) : undefined) ??
      wsBridge.tabsById.get(wsBridge.activeTabId);
    return tab?.relPath ?? null;
  }

  /**
   * Flushes any modified tabs in the workspace shadow doc back to their real `.md` files
   * on disk, preserving YAML frontmatter verbatim (and bumping `updated` for specs).
   */
  syncBridgeToMarkdown(studioId: string): boolean {
    const wsBridge = this.byStudioId.get(studioId);
    if (!wsBridge) return false;

    const tabsDir = join(wsBridge.bridgeDir, 'doc', 'tabs');
    let anyFlushed = false;

    for (const tab of wsBridge.tabsById.values()) {
      if (!existsSync(dirname(tab.absPath))) continue;
      const tabPath = join(tabsDir, `${tab.tabId}.json`);
      const diskDoc = readJsonSafe<DiskDoc | null>(tabPath, null);
      if (!diskDoc) continue;

      let nextBody: string;
      try {
        const state = committed(docFromDisk(diskDoc));
        nextBody = normalizeMdBody(blocksToMarkdown(state.blocks));
      } catch (err) {
        this.log(`doc-bridge export failed for ${tab.relPath}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }

      const nextBodyHash = sha256(nextBody);
      if (nextBodyHash === tab.lastSyncedBodyHash) continue;

      const currentRaw = existsSync(tab.absPath) ? readFileSync(tab.absPath, 'utf8') : '';
      const { hasFrontmatter, data } = parseFrontmatter(currentRaw);

      let fullContent: string;
      if (hasFrontmatter) {
        const nextFm: Record<string, unknown> = { ...data };
        if (tab.kind === 'spec' || 'updated' in nextFm) {
          nextFm.updated = isoDate();
        }
        fullContent = stringifyFrontmatter(nextFm, nextBody);
      } else {
        fullContent = `${nextBody}\n`;
      }

      tab.lastSyncedBodyHash = nextBodyHash;
      tab.lastWrittenFullHash = sha256(fullContent);
      writeFileAtomic(tab.absPath, fullContent);
      anyFlushed = true;

      this.events.emit(
        tab.workspaceId,
        tab.kind === 'spec' ? 'specs' : 'engineering',
        tab.relPath,
        tab.entityName,
      );
    }

    if (anyFlushed) {
      this.persistMeta(wsBridge);
    }
    return anyFlushed;
  }

  /**
   * Pushes external `.md` modifications (from Agents, terminal, or Markdown code editor)
   * into the workspace shadow doc's matching tab so Studio's `docs-editor` hot-updates in place.
   */
  syncExternalMarkdownIfChanged(absPath: string): boolean {
    const found = this.bySourcePath.get(absPath);
    if (!found || !existsSync(absPath)) return false;
    const { wsBridge, tab } = found;

    const raw = readFileSync(absPath, 'utf8');
    const fullHash = sha256(raw);
    if (fullHash === tab.lastWrittenFullHash) {
      return false;
    }

    const { body } = parseFrontmatter(raw);
    const normBody = normalizeMdBody(body);
    const bodyHash = sha256(normBody);
    if (bodyHash === tab.lastSyncedBodyHash) {
      tab.lastWrittenFullHash = fullHash;
      return false;
    }

    const tabLabel = `${tab.entityName} / ${basename(tab.absPath)}`;
    this.upsertTabInDiskDoc(wsBridge.bridgeDir, tab.tabId, tabLabel, normBody);
    tab.lastSyncedBodyHash = bodyHash;
    tab.lastWrittenFullHash = fullHash;
    this.persistMeta(wsBridge);
    return true;
  }
}
