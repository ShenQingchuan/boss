import type {
  ArtifactCommentsResponse,
  ArtifactOpenResponse,
  ArtifactScope,
  ArtifactSummary,
  ArtifactType,
  CommentThread,
  EngineeringUnitDetail,
  EngineeringUnitSummary,
  FsBrowseResponse,
  KanbanBoardConfig,
  KanbanCardView,
  KanbanHistoryResponse,
  KanbanLaneId,
  KanbanMode,
  KanbanPriority,
  KanbanStateResponse,
  MarkdownDocOpenResponse,
  SessionStatus,
  SpecDetail,
  SpecFrontmatter,
  SpecListItem,
  WorkspaceEvent,
  WorkspaceRecord,
  WorkspaceSummary,
  WorkspaceWorktreesResponse,
} from '../../shared/types.ts';

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { error: text };
    }
  }
  if (!res.ok) {
    const msg =
      typeof json.error === 'string'
        ? json.error
        : typeof json.message === 'string'
          ? json.message
          : `HTTP ${res.status}`;
    throw new ApiError(res.status, msg, json);
  }
  return json as T;
}

export function artifactApiBase(
  wid: string,
  scope: ArtifactScope,
  slug: string,
  specName?: string,
): string {
  const w = encodeURIComponent(wid);
  if (scope === 'spec' && specName) {
    return `/api/workspaces/${w}/artifacts/spec/${encodeURIComponent(specName)}/${encodeURIComponent(slug)}`;
  }
  return `/api/workspaces/${w}/artifacts/project/${encodeURIComponent(slug)}`;
}

export const api = {
  // Workspaces
  listWorkspaces: () => req<{ workspaces: WorkspaceSummary[] }>('/api/workspaces'),
  registerWorkspace: (projectDir: string, name?: string) =>
    req<{ workspace: WorkspaceRecord }>('/api/workspaces/register', {
      method: 'POST',
      body: JSON.stringify({ projectDir, ...(name ? { name } : {}) }),
    }),
  deleteWorkspace: (wid: string) =>
    req<{ ok: boolean }>(`/api/workspaces/${encodeURIComponent(wid)}`, { method: 'DELETE' }),
  listWorktrees: (wid: string, fresh?: boolean) =>
    req<WorkspaceWorktreesResponse>(
      `/api/workspaces/${encodeURIComponent(wid)}/worktrees${fresh ? '?fresh=1' : ''}`,
    ),
  browseFs: (params?: { path?: string; showHidden?: boolean; query?: string }) => {
    const qs = new URLSearchParams();
    if (params?.path) qs.set('path', params.path);
    if (params?.showHidden) qs.set('showHidden', '1');
    if (params?.query) qs.set('query', params.query);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return req<FsBrowseResponse>(`/api/fs/browse${suffix}`);
  },

  // Specs
  listSpecs: (wid: string) =>
    req<{ specs: SpecListItem[] }>(`/api/workspaces/${encodeURIComponent(wid)}/specs`),
  getSpec: (wid: string, specName: string, doc?: string) => {
    const qs = doc && doc !== 'README.md' ? `?doc=${encodeURIComponent(doc)}` : '';
    return req<{ spec: SpecDetail }>(
      `/api/workspaces/${encodeURIComponent(wid)}/specs/${encodeURIComponent(specName)}${qs}`,
    );
  },
  updateSpec: (
    wid: string,
    specName: string,
    payload: { doc?: string; frontmatter?: Partial<SpecFrontmatter>; markdown?: string },
  ) =>
    req<{ spec: SpecDetail }>(
      `/api/workspaces/${encodeURIComponent(wid)}/specs/${encodeURIComponent(specName)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
    ),
  openSpecDoc: (wid: string, specName: string, payload?: { doc?: string; lang?: string }) =>
    req<MarkdownDocOpenResponse>(
      `/api/workspaces/${encodeURIComponent(wid)}/specs/${encodeURIComponent(specName)}/open`,
      { method: 'POST', body: JSON.stringify(payload ?? {}) },
    ),

  // Engineering
  listEngineering: (wid: string) =>
    req<{ units: EngineeringUnitSummary[] }>(`/api/workspaces/${encodeURIComponent(wid)}/engineering`),
  getEngineeringUnit: (wid: string, unit: string, doc?: string) => {
    const qs = doc ? `?doc=${encodeURIComponent(doc)}` : '';
    return req<EngineeringUnitDetail>(
      `/api/workspaces/${encodeURIComponent(wid)}/engineering/${encodeURIComponent(unit)}${qs}`,
    );
  },
  updateEngineeringDoc: (
    wid: string,
    unit: string,
    payload: { doc?: string; markdown: string },
  ) =>
    req<EngineeringUnitDetail>(
      `/api/workspaces/${encodeURIComponent(wid)}/engineering/${encodeURIComponent(unit)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
    ),
  openEngineeringDoc: (wid: string, unit: string, payload?: { doc?: string; lang?: string }) =>
    req<MarkdownDocOpenResponse>(
      `/api/workspaces/${encodeURIComponent(wid)}/engineering/${encodeURIComponent(unit)}/open`,
      { method: 'POST', body: JSON.stringify(payload ?? {}) },
    ),

  // Kanban
  getKanban: (wid: string) =>
    req<KanbanStateResponse>(`/api/workspaces/${encodeURIComponent(wid)}/kanban`),
  initKanban: (wid: string, payload: { projectName?: string; mode?: KanbanMode; wipLimit?: number }) =>
    req<KanbanStateResponse>(`/api/workspaces/${encodeURIComponent(wid)}/kanban/init`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateBoard: (wid: string, payload: Partial<Pick<KanbanBoardConfig, 'projectName' | 'mode' | 'wipLimit'>>) =>
    req<KanbanStateResponse>(`/api/workspaces/${encodeURIComponent(wid)}/kanban/board`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  createCard: (
    wid: string,
    payload: {
      kind?: 'feat' | 'fix';
      title: string;
      lane?: KanbanLaneId;
      spec: string;
      priority?: KanbanPriority;
      assigned?: string;
      worktree?: string;
      body?: string;
    },
  ) =>
    req<{ card: KanbanCardView }>(`/api/workspaces/${encodeURIComponent(wid)}/kanban/cards`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCard: (
    wid: string,
    cardId: string,
    payload: {
      title?: string;
      lane?: KanbanLaneId;
      spec?: string;
      priority?: KanbanPriority;
      assigned?: string;
      worktree?: string;
      order?: number;
      body?: string;
      force?: boolean;
    },
  ) =>
    req<{ card: KanbanCardView }>(
      `/api/workspaces/${encodeURIComponent(wid)}/kanban/cards/${encodeURIComponent(cardId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  archiveCard: (
    wid: string,
    cardId: string,
    payload: { result?: string; changedFiles?: string[] },
  ) =>
    req<{ ok: boolean }>(
      `/api/workspaces/${encodeURIComponent(wid)}/kanban/cards/${encodeURIComponent(cardId)}/archive`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  deleteCard: (wid: string, cardId: string) =>
    req<{ ok: boolean }>(
      `/api/workspaces/${encodeURIComponent(wid)}/kanban/cards/${encodeURIComponent(cardId)}`,
      { method: 'DELETE' },
    ),
  getHistory: (wid: string) =>
    req<KanbanHistoryResponse>(`/api/workspaces/${encodeURIComponent(wid)}/kanban/history`),

  // Artifacts
  listArtifacts: (wid: string, params?: { scope?: 'all' | ArtifactScope; spec?: string; type?: ArtifactType }) => {
    const q = new URLSearchParams();
    if (params?.scope && params.scope !== 'all') q.set('scope', params.scope);
    if (params?.spec) q.set('spec', params.spec);
    if (params?.type) q.set('type', params.type);
    const qs = q.toString();
    return req<{ artifacts: ArtifactSummary[] }>(
      `/api/workspaces/${encodeURIComponent(wid)}/artifacts${qs ? `?${qs}` : ''}`,
    );
  },
  createArtifact: (
    wid: string,
    payload: { scope: ArtifactScope; specName?: string; slug: string; type: ArtifactType; title: string },
  ) =>
    req<{ artifact: ArtifactSummary }>(`/api/workspaces/${encodeURIComponent(wid)}/artifacts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  openArtifact: (wid: string, scope: ArtifactScope, slug: string, specName?: string) =>
    req<ArtifactOpenResponse>(`${artifactApiBase(wid, scope, slug, specName)}/open`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  listComments: (wid: string, scope: ArtifactScope, slug: string, specName?: string) =>
    req<ArtifactCommentsResponse>(`${artifactApiBase(wid, scope, slug, specName)}/comments`),
  createComment: (
    wid: string,
    scope: ArtifactScope,
    slug: string,
    specName: string | undefined,
    payload: { text: string; sendToAgent?: boolean; anchor?: CommentThread['anchor'] },
  ) =>
    req<{ thread: CommentThread; session?: SessionStatus }>(
      `${artifactApiBase(wid, scope, slug, specName)}/comments`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  patchComment: (
    wid: string,
    scope: ArtifactScope,
    slug: string,
    specName: string | undefined,
    cid: string,
    payload: { action?: 'resolve' | 'reopen' | 'reply' | 'send'; reply?: string; text?: string; status?: 'open' | 'resolved' },
  ) =>
    req<{ thread: CommentThread; session?: SessionStatus }>(
      `${artifactApiBase(wid, scope, slug, specName)}/comments/${encodeURIComponent(cid)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  askAgent: (
    wid: string,
    scope: ArtifactScope,
    slug: string,
    specName: string | undefined,
    text: string,
  ) =>
    req<{ ok: boolean; thread?: CommentThread; session?: SessionStatus }>(
      `${artifactApiBase(wid, scope, slug, specName)}/ask`,
      { method: 'POST', body: JSON.stringify({ text }) },
    ),
  startAgentSession: (
    wid: string,
    scope: ArtifactScope,
    slug: string,
    specName: string | undefined,
    payload: { text: string; model?: string },
  ) =>
    req<{ ok: boolean; conversationId?: string; session?: SessionStatus }>(
      `${artifactApiBase(wid, scope, slug, specName)}/start-session`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  listAntigravityModels: () =>
    req<{ models: Array<{ id: string; label: string }> }>('/api/antigravity/models'),
};

export function subscribeWorkspaceEvents(
  wid: string,
  onEvent: (ev: WorkspaceEvent) => void,
  onStatus: (status: 'connected' | 'reconnecting' | 'offline') => void,
): () => void {
  const es = new EventSource(`/api/workspaces/${encodeURIComponent(wid)}/events`);
  es.onopen = () => onStatus('connected');
  es.onmessage = (e) => {
    try {
      const parsed = JSON.parse(e.data) as WorkspaceEvent;
      onEvent(parsed);
    } catch {
      // ignore malformed event
    }
  };
  es.onerror = () => {
    onStatus(es.readyState === EventSource.CONNECTING ? 'reconnecting' : 'offline');
  };
  return () => {
    es.close();
  };
}
