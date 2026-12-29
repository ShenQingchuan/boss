export type RouteMatch =
  | { view: 'home' }
  | { view: 'specs'; wid: string; specName?: string }
  | { view: 'artifacts'; wid: string }
  | { view: 'artifact-host'; wid: string; scope: 'project'; slug: string }
  | { view: 'artifact-host'; wid: string; scope: 'spec'; specName: string; slug: string }
  | { view: 'kanban'; wid: string; cardId?: string };

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function parseRoute(pathname: string): RouteMatch {
  const parts = pathname.split('/').filter(Boolean).map(safeDecode);
  if (parts.length === 0 || parts[0] !== 'w' || !parts[1]) {
    return { view: 'home' };
  }
  const wid = parts[1];
  const section = parts[2] ?? 'specs';
  if (section === 'specs') {
    return { view: 'specs', wid, ...(parts[3] ? { specName: parts[3] } : {}) };
  }
  if (section === 'kanban') {
    return { view: 'kanban', wid, ...(parts[3] ? { cardId: parts[3] } : {}) };
  }
  if (section === 'artifacts') {
    if (parts[3] === 'project' && parts[4]) {
      return { view: 'artifact-host', wid, scope: 'project', slug: parts[4] };
    }
    if (parts[3] === 'spec' && parts[4] && parts[5]) {
      return { view: 'artifact-host', wid, scope: 'spec', specName: parts[4], slug: parts[5] };
    }
    return { view: 'artifacts', wid };
  }
  return { view: 'specs', wid };
}

export function navigate(to: string, replace = false): void {
  if (location.pathname + location.search === to) return;
  if (replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function workspaceHref(wid: string, tab: 'specs' | 'artifacts' | 'kanban' = 'specs'): string {
  return `/w/${encodeURIComponent(wid)}/${tab}`;
}

export function specHref(wid: string, specName: string): string {
  return `/w/${encodeURIComponent(wid)}/specs/${encodeURIComponent(specName)}`;
}

export function kanbanCardHref(wid: string, cardId: string): string {
  return `/w/${encodeURIComponent(wid)}/kanban/${encodeURIComponent(cardId)}`;
}

export function artifactHref(
  wid: string,
  scope: 'project' | 'spec',
  slug: string,
  specName?: string,
): string {
  if (scope === 'spec' && specName) {
    return `/w/${encodeURIComponent(wid)}/artifacts/spec/${encodeURIComponent(specName)}/${encodeURIComponent(slug)}`;
  }
  return `/w/${encodeURIComponent(wid)}/artifacts/project/${encodeURIComponent(slug)}`;
}
