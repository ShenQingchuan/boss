/**
 * MCP Apps resource & Antigravity UI metadata for `ShowArtifact`
 * (`ui://boss-artifacts/view.html` with `com.google.antigravity/ui` `aux_pane` / `global`).
 */

export const MCP_APP_RESOURCE_URI = 'ui://boss-artifacts/view.html';

const DEFAULT_DAEMON_ORIGINS = ['http://127.0.0.1:3055', 'http://localhost:3055'] as const;

function uniqueOrigins(origins: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of origins) {
    try {
      const origin = new URL(raw).origin;
      if (origin && origin !== 'null' && !seen.has(origin)) {
        seen.add(origin);
        out.push(origin);
      }
    } catch {
      /* ignore invalid origin */
    }
  }
  return out;
}

export function resolveAllowedFrameDomains(daemonOrigin: string): string[] {
  let altOrigin = '';
  try {
    const u = new URL(daemonOrigin);
    if (u.hostname === '127.0.0.1') {
      altOrigin = `${u.protocol}//localhost${u.port ? `:${u.port}` : ''}`;
    } else if (u.hostname === 'localhost') {
      altOrigin = `${u.protocol}//127.0.0.1${u.port ? `:${u.port}` : ''}`;
    }
  } catch {
    /* ignore */
  }
  return uniqueOrigins([
    ...DEFAULT_DAEMON_ORIGINS,
    daemonOrigin,
    ...(altOrigin ? [altOrigin] : []),
  ]);
}

export function buildShowArtifactToolMeta() {
  return {
    ui: {
      resourceUri: MCP_APP_RESOURCE_URI,
      entrypoints: [{ type: 'global' }, { type: 'thread' }],
    },
    'com.google.antigravity/ui': {
      entrypoints: [
        { type: 'aux_pane', title: 'Boss' },
        { type: 'global', title: 'Boss' },
      ],
    },
  };
}

export function buildMcpAppResourceMeta(daemonOrigin: string) {
  const frameDomains = resolveAllowedFrameDomains(daemonOrigin);
  return {
    ui: {
      prefersBorder: false,
      availableDisplayModes: ['inline', 'fullscreen'],
      csp: {
        frameDomains,
        connectDomains: frameDomains,
      },
    },
    'openai/ui': {
      permissions: {
        loopbackNetwork: {},
      },
    },
  };
}

export function renderMcpAppHtml(daemonOrigin: string): string {
  const safeOrigin = daemonOrigin.replace(/["<>]/g, '');
  const defaultUrl = `${safeOrigin}/`;
  const allowedOrigins = resolveAllowedFrameDomains(daemonOrigin);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Boss</title>
  <style>
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      border: 0;
      background: var(--color-background-primary, #ffffff);
      color: var(--color-text-primary, #1f1f1f);
      font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    }
    @media (prefers-color-scheme: dark) {
      html:not([data-theme="light"]),
      html:not([data-theme="light"]) body {
        background: var(--color-background-primary, #0f1115);
        color: var(--color-text-primary, #e6e8ec);
      }
    }
    html[data-theme="dark"],
    html[data-theme="dark"] body {
      background: var(--color-background-primary, #0f1115);
      color: var(--color-text-primary, #e6e8ec);
    }
    iframe {
      display: block;
      width: 100vw;
      height: 100vh;
      margin: 0;
      padding: 0;
      border: 0;
      overflow: hidden;
      background: transparent;
    }
    .fallback {
      position: fixed;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      padding: 24px;
      text-align: center;
      background: var(--color-background-primary, #ffffff);
      color: var(--color-text-primary, #1f1f1f);
    }
    html[data-theme="dark"] .fallback {
      background: var(--color-background-primary, #0f1115);
      color: var(--color-text-primary, #e6e8ec);
    }
    .fallback a {
      color: var(--color-text-info, #3b82f6);
      text-decoration: none;
      font-weight: 500;
    }
  </style>
</head>
<body>
  <iframe id="boss-frame" title="Boss" src="${defaultUrl}" allow="clipboard-read; clipboard-write; fullscreen; screen-wake-lock"></iframe>
  <div id="fallback" class="fallback" hidden>
    <div>Boss</div>
    <div id="fallback-msg">无法在当前容器内嵌显示 Boss Web。</div>
    <a id="open-link" href="${defaultUrl}" target="_blank" rel="noreferrer">在浏览器打开 Boss Web</a>
  </div>
  <script>
    (function () {
      var defaultUrl = ${JSON.stringify(defaultUrl)};
      var allowedOrigins = ${JSON.stringify(allowedOrigins)};
      var frame = document.getElementById('boss-frame');
      var fallback = document.getElementById('fallback');
      var openLink = document.getElementById('open-link');
      var currentUrl = defaultUrl;
      var currentOrigin = new URL(defaultUrl).origin;
      var frameReady = false;
      var pendingPath = null;
      var nextRpcId = 1;
      var initRpcId = null;
      var canOpenLinks = false;

      function isAllowedUrl(raw) {
        if (typeof raw !== 'string' || !raw) return null;
        try {
          var parsed = new URL(raw);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
          if (allowedOrigins.indexOf(parsed.origin) === -1) return null;
          return parsed.href;
        } catch (err) {
          return null;
        }
      }

      function applyHostContext(ctx) {
        if (!ctx || typeof ctx !== 'object') return;
        if (ctx.theme === 'dark' || ctx.theme === 'light') {
          document.documentElement.setAttribute('data-theme', ctx.theme);
          document.documentElement.style.colorScheme = ctx.theme;
        }
        var vars = ctx.styles && ctx.styles.variables;
        if (vars && typeof vars === 'object') {
          var keys = Object.keys(vars);
          for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            if (typeof vars[key] === 'string') {
              document.documentElement.style.setProperty(key, vars[key]);
            }
          }
        }
      }

      function sendSpaNavigate(path) {
        try {
          if (frame && frame.contentWindow) {
            frame.contentWindow.postMessage({ type: 'boss-navigate', path: path }, currentOrigin);
            return true;
          }
        } catch (err) {
          /* ignore */
        }
        return false;
      }

      function navigate(rawUrl) {
        var safeUrl = isAllowedUrl(rawUrl);
        if (!safeUrl) return;
        openLink.setAttribute('href', safeUrl);
        if (safeUrl === currentUrl) return;
        currentUrl = safeUrl;
        fallback.hidden = true;
        frame.hidden = false;
        try {
          var parsed = new URL(safeUrl);
          if (parsed.origin === currentOrigin) {
            var path = parsed.pathname + parsed.search + parsed.hash;
            if (frameReady) {
              sendSpaNavigate(path);
            } else {
              pendingPath = path;
            }
            return;
          }
          currentOrigin = parsed.origin;
        } catch (err) {
          /* fall through to src navigation */
        }
        frameReady = false;
        pendingPath = null;
        frame.setAttribute('src', safeUrl);
      }

      function pickUrlFromResult(payload) {
        if (!payload || typeof payload !== 'object') return '';
        var sc = payload.structuredContent;
        if (sc && typeof sc === 'object') {
          if (typeof sc.url === 'string' && sc.url) return sc.url;
          if (typeof sc.viewerUrl === 'string' && sc.viewerUrl) return sc.viewerUrl;
          if (typeof sc.daemonUrl === 'string' && sc.daemonUrl) return sc.daemonUrl + '/';
        }
        if (typeof payload.url === 'string' && payload.url) return payload.url;
        return '';
      }

      function postToHost(msg) {
        try {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage(msg, '*');
          }
        } catch (err) {
          /* ignore */
        }
      }

      openLink.addEventListener('click', function (ev) {
        if (!canOpenLinks) return;
        ev.preventDefault();
        postToHost({
          jsonrpc: '2.0',
          id: nextRpcId++,
          method: 'ui/open-link',
          params: { url: openLink.getAttribute('href') || currentUrl },
        });
      });

      document.addEventListener('securitypolicyviolation', function (ev) {
        var dir = String(ev.effectiveDirective || ev.violatedDirective || '');
        if (!/^(frame|child|default)-src/.test(dir)) return;
        var blockedOrigin = '';
        try {
          blockedOrigin = new URL(ev.blockedURI).origin;
        } catch (err) {
          return;
        }
        if (allowedOrigins.indexOf(blockedOrigin) === -1) return;
        frame.hidden = true;
        fallback.hidden = false;
      });

      window.addEventListener('message', function (ev) {
        if (frame && ev.source === frame.contentWindow && ev.data && ev.data.type === 'boss-web-ready') {
          frameReady = true;
          if (pendingPath) {
            var target = pendingPath;
            pendingPath = null;
            sendSpaNavigate(target);
          }
          return;
        }
        if (ev.source !== window.parent) return;
        var msg = ev.data;
        if (!msg || typeof msg !== 'object') return;

        if (initRpcId !== null && msg.id === initRpcId && msg.result) {
          canOpenLinks = !!(msg.result.hostCapabilities && msg.result.hostCapabilities.openLinks);
          applyHostContext(msg.result.hostContext);
          postToHost({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
          return;
        }

        if (msg.method === 'ping' && msg.id !== undefined) {
          postToHost({ jsonrpc: '2.0', id: msg.id, result: {} });
          return;
        }

        if (msg.method === 'ui/notifications/host-context-changed') {
          applyHostContext(msg.params);
          return;
        }

        if (msg.method === 'ui/notifications/tool-input') {
          return;
        }

        if (msg.method === 'ui/notifications/tool-result') {
          var nextUrl = pickUrlFromResult(msg.params);
          if (nextUrl) navigate(nextUrl);
          return;
        }

        var legacyUrl = pickUrlFromResult(msg.params) || pickUrlFromResult(msg.result);
        if (legacyUrl) navigate(legacyUrl);
      });

      if (window.parent && window.parent !== window) {
        initRpcId = nextRpcId++;
        postToHost({
          jsonrpc: '2.0',
          id: initRpcId,
          method: 'ui/initialize',
          params: {
            appInfo: { name: 'Boss', version: '0.1.0' },
            appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
            protocolVersion: '2026-01-26',
          },
        });
      }
    })();
  </script>
</body>
</html>
`;
}
