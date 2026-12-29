/**
 * MCP Apps resource & Antigravity UI metadata for `ShowArtifact`
 * (`ui://boss-artifacts/view.html` with `com.google.antigravity/ui` `aux_pane` / `global`).
 */

export const MCP_APP_RESOURCE_URI = 'ui://boss-artifacts/view.html';

export function buildShowArtifactToolMeta() {
  return {
    ui: {
      resourceUri: MCP_APP_RESOURCE_URI,
      entrypoints: [{ type: 'global' }, { type: 'thread' }],
    },
    'com.google.antigravity/ui': {
      entrypoints: [
        { type: 'aux_pane', title: 'Boss Artifacts' },
        { type: 'global', title: 'Boss Artifacts' },
      ],
    },
  };
}

export function buildMcpAppResourceMeta(daemonOrigin: string) {
  return {
    ui: {
      csp: {
        frameDomains: [daemonOrigin],
        connectDomains: [daemonOrigin],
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
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Boss Artifacts</title>
  <style>
    html, body, iframe { margin: 0; padding: 0; width: 100%; height: 100%; border: 0; overflow: hidden; background: #0f1115; color: #e6e8ec; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    .empty { display: flex; align-items: center; justify-content: center; height: 100%; flex-direction: column; gap: 12px; }
    a { color: #6ea8fe; text-decoration: none; }
  </style>
</head>
<body>
  <div id="root" class="empty">
    <div>Boss Artifacts</div>
    <a id="open" href="${safeOrigin}/" target="_blank" rel="noreferrer">Open Boss Web</a>
  </div>
  <script>
    (function () {
      var origin = ${JSON.stringify(safeOrigin)};
      function mount(url) {
        if (!url || !url.startsWith(origin)) return;
        var root = document.getElementById('root');
        root.className = '';
        root.innerHTML = '';
        var frame = document.createElement('iframe');
        frame.src = url;
        frame.allow = 'clipboard-read; clipboard-write';
        root.appendChild(frame);
      }
      window.addEventListener('message', function (ev) {
        var data = ev.data || {};
        if (data.params && data.params.url) mount(data.params.url);
        if (data.result && data.result.structuredContent && data.result.structuredContent.viewerUrl) {
          mount(data.result.structuredContent.viewerUrl);
        }
      });
    })();
  </script>
</body>
</html>
`;
}
