import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import type { WorkspaceSummary } from '../shared/types.ts';
import { api, subscribeWorkspaceEvents } from './lib/api.ts';
import { parseRoute, type RouteMatch } from './lib/router.ts';
import { useAppStore } from './store/useAppStore.ts';
import { TopBar } from './components/TopBar.tsx';
import { ToastHost } from './components/UiPrimitives.tsx';
import { WorkspaceSwitcher } from './views/WorkspaceSwitcher.tsx';
import { SpecsView } from './views/SpecsView.tsx';
import { EngineeringView } from './views/EngineeringView.tsx';
import { KanbanView } from './views/KanbanView.tsx';
import { ArtifactsGallery } from './views/ArtifactsGallery.tsx';
import { ArtifactHost } from './views/ArtifactHost.tsx';

export function App() {
  const [route, setRoute] = useState<RouteMatch>(() => parseRoute(location.pathname, location.search));
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(true);
  const [refreshToken, setRefreshToken] = useState(0);

  const theme = useAppStore((s) => s.theme);
  const setSseStatus = useAppStore((s) => s.setSseStatus);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute(location.pathname, location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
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
  const activeWorkspace = activeWid ? workspaces.find((w) => w.id === activeWid) : undefined;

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
        if (ev.type === 'specs' || ev.type === 'kanban' || ev.type === 'artifacts') {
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
          ) : route.view === 'specs' ? (
            <SpecsView
              wid={route.wid}
              selectedSpecName={route.specName}
              selectedDoc={route.doc}
              refreshToken={refreshToken}
            />
          ) : route.view === 'engineering' ? (
            <EngineeringView
              wid={route.wid}
              selectedUnit={route.unit}
              selectedDoc={route.doc}
              refreshToken={refreshToken}
            />
          ) : route.view === 'kanban' ? (
            <KanbanView
              wid={route.wid}
              selectedCardId={route.cardId}
              refreshToken={refreshToken}
            />
          ) : route.view === 'artifacts' ? (
            <ArtifactsGallery wid={route.wid} refreshToken={refreshToken} />
          ) : (
            <ArtifactHost
              wid={route.wid}
              workspaceName={activeWorkspace?.name ?? route.wid}
              scope={route.scope}
              slug={route.slug}
              specName={route.scope === 'spec' ? route.specName : undefined}
              refreshToken={refreshToken}
            />
          )}
        </div>
        <ToastHost />
      </AppShell>
    </Theme>
  );
}
