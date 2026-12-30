import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import type { GitWorktreeItem, WorkspaceSummary } from '../shared/types.ts';
import { api, subscribeWorkspaceEvents } from './lib/api.ts';
import { navigate, parseRoute, type RouteMatch } from './lib/router.ts';
import { useAppStore } from './store/useAppStore.ts';
import { TopBar } from './components/TopBar.tsx';
import { ToastHost } from './components/UiPrimitives.tsx';
import { WorkspaceSwitcher } from './views/WorkspaceSwitcher.tsx';

// Code-split heavy workspace sub-views so the home Projects view paints immediately
const SpecsView = lazy(() => import('./views/SpecsView.tsx').then((m) => ({ default: m.SpecsView })));
const EngineeringView = lazy(() =>
  import('./views/EngineeringView.tsx').then((m) => ({ default: m.EngineeringView })),
);
const KanbanView = lazy(() => import('./views/KanbanView.tsx').then((m) => ({ default: m.KanbanView })));
const ArtifactsGallery = lazy(() =>
  import('./views/ArtifactsGallery.tsx').then((m) => ({ default: m.ArtifactsGallery })),
);
const ArtifactHost = lazy(() => import('./views/ArtifactHost.tsx').then((m) => ({ default: m.ArtifactHost })));

function ViewFallback() {
  return (
    <div className="flex-1 flex items-center justify-center">
      <Spinner size="sm" aria-label="Loading" />
    </div>
  );
}

export function App() {
  const [route, setRoute] = useState<RouteMatch>(() => parseRoute(location.pathname, location.search));
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(true);
  const [refreshToken, setRefreshToken] = useState(0);
  const [worktreesByWid, setWorktreesByWid] = useState<{ wid: string; items: GitWorktreeItem[] }>({
    wid: '',
    items: [],
  });

  // Remember last visited spec/engineering selection per workspace so keep-alive views resume seamlessly
  const [mountedViews, setMountedViews] = useState<{ wid: string; specs: boolean; engineering: boolean }>({
    wid: '',
    specs: false,
    engineering: false,
  });
  const [lastSpec, setLastSpec] = useState<{ wid: string; specName?: string; doc?: string }>({ wid: '' });
  const [lastEng, setLastEng] = useState<{ wid: string; unit?: string; doc?: string }>({ wid: '' });

  const theme = useAppStore((s) => s.theme);
  const setSseStatus = useAppStore((s) => s.setSseStatus);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute(location.pathname, location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Support 0ms in-place navigation from Antigravity MCP App host without reloading the iframe
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== window.parent) return;
      const msg = ev.data;
      if (msg && typeof msg === 'object' && msg.type === 'boss-navigate' && typeof msg.path === 'string') {
        if (msg.path.startsWith('/')) {
          navigate(msg.path, true);
        }
      }
    };
    window.addEventListener('message', onMessage);
    if (window.parent && window.parent !== window) {
      try {
        window.parent.postMessage({ type: 'boss-web-ready' }, '*');
      } catch {
        /* ignore */
      }
    }
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const refreshWorkspaces = useCallback(async () => {
    try {
      const res = await api.listWorkspaces();
      setWorkspaces(res.workspaces);
    } catch {
      // keep existing list
    } finally {
      setLoadingWorkspaces(false);
    }
  }, []);

  useEffect(() => {
    void refreshWorkspaces();
  }, [refreshWorkspaces]);

  const activeWid = route.view === 'home' ? undefined : route.wid;
  const activeWorkspace = activeWid
    ? workspaces.find((w) => w.id === activeWid)
      ?? workspaces.find((w) => w.worktrees?.some((wt) => wt.id === activeWid))
    : undefined;

  const refreshActiveWorktrees = useCallback(async () => {
    if (!activeWid) return;
    try {
      const res = await api.listWorktrees(activeWid, true);
      setWorktreesByWid({ wid: activeWid, items: res.worktrees });
    } catch {
      // keep existing worktrees snapshot
    }
  }, [activeWid]);

  useEffect(() => {
    if (!activeWid) return;
    let cancelled = false;
    void api
      .listWorktrees(activeWid, true)
      .then((res) => {
        if (!cancelled) {
          setWorktreesByWid({ wid: activeWid, items: res.worktrees });
        }
      })
      .catch(() => {
        // fallback to workspace summary snapshot
      });
    return () => {
      cancelled = true;
    };
  }, [activeWid]);

  const activeWorktrees =
    activeWid && worktreesByWid.wid === activeWid
      ? worktreesByWid.items
      : (activeWorkspace?.worktrees ?? []);

  useEffect(() => {
    if (!activeWid) {
      setMountedViews({ wid: '', specs: false, engineering: false });
      return;
    }
    setMountedViews((prev) => {
      const base = prev.wid === activeWid ? prev : { wid: activeWid, specs: false, engineering: false };
      return {
        wid: activeWid,
        specs: base.specs || route.view === 'specs',
        engineering: base.engineering || route.view === 'engineering',
      };
    });
    if (route.view === 'specs') {
      setLastSpec({ wid: activeWid, specName: route.specName, doc: route.doc });
    } else if (route.view === 'engineering') {
      setLastEng({ wid: activeWid, unit: route.unit, doc: route.doc });
    }
  }, [activeWid, route]);

  useEffect(() => {
    if (!activeWid) {
      setSseStatus('idle');
      return;
    }
    const unsub = subscribeWorkspaceEvents(
      activeWid,
      (ev) => {
        if (ev.type === 'connected') return;
        setRefreshToken((n) => n + 1);
        if (ev.type === 'specs' || ev.type === 'kanban' || ev.type === 'artifacts' || ev.type === 'engineering') {
          void refreshWorkspaces();
        }
      },
      (status) => setSseStatus(status),
    );
    return () => {
      unsub();
      setSseStatus('idle');
    };
  }, [activeWid, setSseStatus, refreshWorkspaces]);

  const showSpecs = Boolean(activeWid && mountedViews.wid === activeWid && mountedViews.specs);
  const showEngineering = Boolean(activeWid && mountedViews.wid === activeWid && mountedViews.engineering);

  return (
    <Theme theme={neutralTheme} mode={theme}>
      <AppShell
        height="fill"
        variant="surface"
        contentPadding={0}
        topNav={
          <TopBar
            route={route}
            workspaces={workspaces}
            activeWorkspace={activeWorkspace}
          />
        }
      >
        <div className="h-full w-full flex flex-col min-h-0 overflow-hidden bg-[var(--color-background-body)]">
          {route.view === 'home' ? (
            <WorkspaceSwitcher
              workspaces={workspaces}
              loading={loadingWorkspaces}
              onRefresh={refreshWorkspaces}
            />
          ) : (
            <Suspense fallback={<ViewFallback />}>
              {showSpecs && activeWid ? (
                <div
                  key={`specs:${activeWid}`}
                  className={route.view === 'specs' ? 'flex-1 flex min-h-0 overflow-hidden' : 'hidden'}
                >
                  <SpecsView
                    wid={activeWid}
                    worktrees={activeWorktrees}
                    onRefreshWorktrees={refreshActiveWorktrees}
                    selectedSpecName={
                      route.view === 'specs'
                        ? route.specName
                        : lastSpec.wid === activeWid
                          ? lastSpec.specName
                          : undefined
                    }
                    selectedDoc={
                      route.view === 'specs'
                        ? route.doc
                        : lastSpec.wid === activeWid
                          ? lastSpec.doc
                          : undefined
                    }
                    refreshToken={refreshToken}
                  />
                </div>
              ) : null}

              {showEngineering && activeWid ? (
                <div
                  key={`eng:${activeWid}`}
                  className={route.view === 'engineering' ? 'flex-1 flex min-h-0 overflow-hidden' : 'hidden'}
                >
                  <EngineeringView
                    wid={activeWid}
                    worktrees={activeWorktrees}
                    onRefreshWorktrees={refreshActiveWorktrees}
                    selectedUnit={
                      route.view === 'engineering'
                        ? route.unit
                        : lastEng.wid === activeWid
                          ? lastEng.unit
                          : undefined
                    }
                    selectedDoc={
                      route.view === 'engineering'
                        ? route.doc
                        : lastEng.wid === activeWid
                          ? lastEng.doc
                          : undefined
                    }
                    refreshToken={refreshToken}
                  />
                </div>
              ) : null}

              {route.view === 'kanban' ? (
                <KanbanView
                  wid={route.wid}
                  worktrees={activeWorktrees}
                  onRefreshWorktrees={refreshActiveWorktrees}
                  selectedCardId={route.cardId}
                  refreshToken={refreshToken}
                />
              ) : route.view === 'artifacts' ? (
                <ArtifactsGallery
                  wid={route.wid}
                  worktrees={activeWorktrees}
                  onRefreshWorktrees={refreshActiveWorktrees}
                  refreshToken={refreshToken}
                />
              ) : route.view === 'artifact-host' ? (
                <ArtifactHost
                  wid={route.wid}
                  workspaceName={activeWorkspace?.name ?? route.wid}
                  scope={route.scope}
                  slug={route.slug}
                  specName={route.scope === 'spec' ? route.specName : undefined}
                  refreshToken={refreshToken}
                />
              ) : null}
            </Suspense>
          )}
        </div>
        <ToastHost />
      </AppShell>
    </Theme>
  );
}
