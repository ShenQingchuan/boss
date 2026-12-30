/**
 * Shared TypeScript contracts for Boss Web daemon, CLI bridge, and Workspace UI.
 * Matches boss-integration-contract.md §2 and oa-pruning-blueprint.md §3.
 */

// ── Workspace Registry ──────────────────────────────────────────────────────

export interface WorkspaceRecord {
  id: string;
  name: string;
  projectDir: string;
  createdAt: string;
  lastOpenedAt: string;
}

export interface WorkspaceRegistryFile {
  version: 1;
  workspaces: Record<string, WorkspaceRecord>;
}

export interface GitWorktreeItem {
  id: string;
  path: string;
  branch: string;
  head?: string;
  detached: boolean;
  isMain: boolean;
  dirName: string;
}

export interface WorkspaceSummary extends WorkspaceRecord {
  exists: boolean;
  specCount: number;
  artifactCount: number;
  kanbanCardCount: number;
  kanbanInitialized: boolean;
  gitBranch?: string;
  worktreeCount?: number;
  worktrees?: GitWorktreeItem[];
}

export interface WorkspaceWorktreesResponse {
  workspaceId: string;
  parentWorkspaceId: string;
  projectName: string;
  worktrees: GitWorktreeItem[];
}

export interface HealthResponse {
  ok: true;
  service: 'boss-web';
  version: string;
  pid: number;
  port: number;
  host: string;
  startedAt: string;
  workspaceCount: number;
  studioReady: boolean;
}

// ── Specs ───────────────────────────────────────────────────────────────────

export type SpecStatus =
  | 'unknown'
  | 'draft'
  | 'review'
  | 'approved'
  | 'in_progress'
  | 'shipped'
  | 'deprecated';

export const SPEC_STATUSES: readonly Exclude<SpecStatus, 'unknown'>[] = [
  'draft',
  'review',
  'approved',
  'in_progress',
  'shipped',
  'deprecated',
] as const;

export interface SpecFrontmatter {
  title: string;
  status: SpecStatus;
  owner?: string;
  tags: string[];
  created?: string;
  updated: string;
  summary?: string;
  tracking: string[];
}

export interface SpecArtifactLite {
  slug: string;
  title: string;
  type: ArtifactType;
}

export interface SpecListItem {
  name: string;
  path: string;
  frontmatter: SpecFrontmatter;
  hasFrontmatter: boolean;
  specArtifacts: number;
  kanbanCards: number;
  engineeringUnits: number;
  docs: DocFileItem[];
  artifacts: SpecArtifactLite[];
}

export interface SpecAcceptanceItem {
  text: string;
  checked: boolean;
}

export interface DocFileItem {
  /** Path relative to the spec or engineering unit folder, e.g. `README.md` or `adr/001.md` */
  relPath: string;
  title: string;
  updatedAt: string;
}

export interface MarkdownDocOpenResponse {
  url: string;
  pageUrl?: string;
  serverKind: 'type-server' | 'frame-host' | 'static-fallback';
  studioId: string;
  tabId: string;
  relPath: string;
  title: string;
}

export interface EngineeringUnitSummary {
  unit: string;
  title: string;
  status: string;
  relatedSpecs: string[];
  relatedCards: string[];
  path: string;
  updatedAt: string;
  docCount: number;
  docs: DocFileItem[];
}

export interface EngineeringUnitDetail extends EngineeringUnitSummary {
  activeDoc: string;
  activeDocPath: string;
  activeDocTitle: string;
  markdown: string;
}

export interface SpecDetail extends Omit<SpecListItem, 'kanbanCards' | 'engineeringUnits'> {
  activeDoc: string;
  activeDocPath: string;
  activeDocTitle: string;
  docs: DocFileItem[];
  markdown: string;
  summary: string;
  acceptance: SpecAcceptanceItem[];
  artifacts: ArtifactSummary[];
  kanbanCards: KanbanCardView[];
  engineeringUnits: EngineeringUnitSummary[];
  assets: string[];
  examples: string[];
}

// ── Kanban (Data-Only) ──────────────────────────────────────────────────────

export type KanbanLaneId = 'backlog' | 'todo' | 'in_progress' | 'ready_for_review';
export type KanbanPriority = 'high' | 'medium' | 'low';
export type KanbanMode = 'serial' | 'parallel';

export const KANBAN_LANE_IDS: readonly KanbanLaneId[] = [
  'backlog',
  'todo',
  'in_progress',
  'ready_for_review',
] as const;

export interface KanbanLaneDef {
  id: KanbanLaneId;
  label: string;
  labelEn: string;
}

export interface KanbanBoardConfig {
  version: 1;
  projectName: string;
  mode: KanbanMode;
  wipLimit: number;
  lanes: KanbanLaneDef[];
}

export interface KanbanCardFrontmatter {
  id: string;
  title: string;
  lane: KanbanLaneId;
  spec: string;
  priority: KanbanPriority;
  assigned?: string;
  worktree?: string;
  order?: number;
  created: string;
  updated: string;
}

export interface KanbanValidationIssue {
  cardId: string;
  field: string;
  code: 'missing_spec' | 'invalid_spec_path' | 'invalid_id' | 'invalid_lane' | 'missing_worktree' | 'duplicate_worktree';
  message: string;
}

export interface KanbanCardView extends KanbanCardFrontmatter {
  body: string;
  path: string;
  specExists: boolean;
  specMeta?: {
    name: string;
    title: string;
    status: SpecStatus;
    summary?: string;
    acceptance: SpecAcceptanceItem[];
  };
  linkedEngineering: EngineeringUnitSummary[];
  validationIssues: KanbanValidationIssue[];
}

export interface KanbanHistoryEntry {
  id: string;
  title: string;
  completedAt: string;
  spec: string;
  result: string;
  changedFiles: string[];
  raw: string;
}

export interface KanbanStateResponse {
  initialized: boolean;
  board: KanbanBoardConfig;
  cards: KanbanCardView[];
  validationErrors: KanbanValidationIssue[];
  historyCount: number;
}

export interface KanbanHistoryResponse {
  markdown: string;
  entries: KanbanHistoryEntry[];
}

// ── Dual-Layer Artifacts (Exact 5 Types) ────────────────────────────────────

export type ArtifactType = 'page' | 'design' | 'whiteboard' | 'docs' | 'slides';
export type ArtifactScope = 'project' | 'spec';

export const ARTIFACT_TYPES: readonly ArtifactType[] = [
  'page',
  'design',
  'whiteboard',
  'docs',
  'slides',
] as const;

export interface ArtifactSummary {
  id: string;
  slug: string;
  title: string;
  type: ArtifactType;
  scope: ArtifactScope;
  specName?: string;
  /** Relative path from projectDir, e.g. ".agents/artifacts/home" */
  relPath: string;
  /** Absolute directory path on disk */
  root: string;
  updatedAt: string;
  createdAt?: string;
  commentCount: number;
  openCommentCount: number;
  ownerSession?: SessionRef;
  hasEntry: boolean;
}

export interface ArtifactOpenResponse {
  artifact: ArtifactSummary;
  url: string;
  pageUrl?: string;
  serverKind: 'type-server' | 'frame-host' | 'static-fallback';
  viewerUrl: string;
  session?: SessionStatus;
}

// ── Comments & Wake / Antigravity Session Bridge ────────────────────────────

export type CommentStatus = 'open' | 'resolved';

export interface CommentMessage {
  id: string;
  author: 'user' | 'agent';
  text: string;
  createdAt: string;
  attachments?: string[];
}

export interface CommentThread {
  id: string;
  artifactId: string;
  status: CommentStatus;
  anchor?: {
    label?: string;
    selector?: string;
    x?: number;
    y?: number;
    page?: string;
  };
  messages: CommentMessage[];
  sentToAgent: boolean;
  sentAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRef {
  harness: 'antigravity';
  session: string;
  workspace?: string;
}

export interface SessionInfo {
  title?: string;
  model?: string;
  effort?: string;
}

export interface SessionStatus {
  ref?: SessionRef;
  info?: SessionInfo;
  nudgeReady: boolean;
  pendingCount: number;
  lastReply?: string;
  lastReplyAt?: string;
  availableModels?: Array<{ id: string; label: string }>;
}

export interface ArtifactCommentsResponse {
  threads: CommentThread[];
  session: SessionStatus;
}

// ── SSE Events ──────────────────────────────────────────────────────────────

export type WorkspaceEventType =
  | 'specs'
  | 'kanban'
  | 'artifacts'
  | 'engineering'
  | 'comments'
  | 'session'
  | 'connected';

export interface WorkspaceEvent {
  type: WorkspaceEventType;
  path?: string;
  id?: string;
  ts: string;
}

// ── Antigravity Hook Payloads ───────────────────────────────────────────────

export type AntigravityHookEvent = 'SessionStart' | 'PreInvocation' | 'Stop';

export interface DaemonHookRequest {
  event: AntigravityHookEvent | 'UserPromptSubmit';
  harness: 'antigravity';
  session: string | null;
  workspace: string | null;
  workspacePaths?: string[];
  cwd?: string;
  take?: boolean;
  reply?: string | null;
}

export interface DaemonHookResponse {
  ok: boolean;
  messages: string[];
  workspaceId?: string;
}

// ── Local Filesystem Browse (Finder-style Workspace Picker) ─────────────────

export interface FsFavorite {
  id: string;
  label: string;
  path: string;
}

export interface FsBreadcrumb {
  name: string;
  path: string;
}

export interface FsDirEntry {
  name: string;
  path: string;
  hasAgents: boolean;
  hasGit: boolean;
  hasSpecs: boolean;
  hasKanban: boolean;
  updatedAt: string;
}

export interface FsBrowseResponse {
  path: string;
  parent: string | null;
  breadcrumbs: FsBreadcrumb[];
  favorites: FsFavorite[];
  entries: FsDirEntry[];
}
