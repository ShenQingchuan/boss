# Boss Plugin for Antigravity

This directory holds the Antigravity plugin template installed by `boss install-plugin` into:

```text
~/.gemini/config/plugins/boss/
├── plugin.json
├── logo.png
├── mcp_config.json    # server: "boss-artifacts"
└── hooks.json         # hook group: "boss-artifacts-comments"
```

## Coexistence with `boss install-hooks`

- Global hooks (`~/.gemini/config/hooks.json`, managed by `boss install-hooks`) use the hook key `"boss-session-start"` to inject the Boss skill-router reminder and flat-skill leak warning.
- This plugin (`~/.gemini/config/plugins/boss/hooks.json`, managed by `boss install-plugin`) uses the distinct hook key `"boss-artifacts-comments"` for `SessionStart`, `PreInvocation`, and `Stop` to bind conversations and deliver "Send to agent" comments from Boss Web.
- No `skills/` directory is created inside `~/.gemini/config/plugins/boss/`, preserving Boss's single-entry router and zero flat-skill leakage invariant.

## Runtime & Endpoint

- Connects to the local **Boss Web** daemon (default `http://127.0.0.1:3055`, managed via `boss service start web --port 3055`).
- Uses Boss's isolated Node.js runtime (`~/.boss/.runtime`) and built CLI bundle (`~/.boss/web/dist/boss-artifacts.mjs`).

## Commands

```bash
boss install-plugin            # install or update (skips if ~/.gemini/config is absent)
boss install-plugin --check    # verify installed plugin health (exit 1 on issue)
boss install-plugin --uninstall
boss install-plugin --force    # create ~/.gemini/config/plugins/boss even if parent is absent
```

Restart Antigravity after installing or updating so it reloads the MCP server and hooks.
