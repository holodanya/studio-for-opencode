# Architecture

This document describes the components of **Studio for OpenCode**, how they
communicate, and how the portable bundle is laid out.

## Components

```
+--------------------------------------------------------------+
|  Desktop Electron shell  (desktop/)                          |
|  - main window, tray, menus                                  |
|  - spawns the server gateway                                  |
|  - in portable builds, embeds Node via Electron              |
+--------------------------------------------------------------+
              |  starts / manages
              v
+--------------------------------------------------------------+
|  Server gateway  (server/)                                   |
|  - serves the web UI and the studio HTTP API                 |
|  - owns config, state, tokens (data\state)                  |
|  - manages the engine subprocess                              |
+--------------------------------------------------------------+
        | HTTP (127.0.0.1:4096)      | serves UI (127.0.0.1:4097)
        v                            v
+------------------------+   +---------------------------------+
|  OpenCode engine       |   |  Web UI (ui/)                  |
|  subprocess (engine/)  |   |  React + xterm + marked, etc.  |
|  opencode.exe v1.19.6  |   |  rendered in the Electron shell |
+------------------------+   +---------------------------------+
```

1. **Desktop Electron shell** (`desktop/`) — the native window and tray. In the
   portable build it runs the server using Electron's embedded Node, so end
   users need no separate Node.js install.
2. **Server gateway** (`server/`) — the backend process. It serves the web UI,
   exposes the studio HTTP API, persists settings/state/tokens under
   `data\state`, manages idle-safe serialized per-directory engine reloads
   (`EngineReloadScheduler`), isolates per-chat `Full Access` approvals via SSE
   (`SessionTrustApprover`), hosts the local OpenCode Go failover proxy
   (`/api/opencode-go/*`) and the optional loopback-only Command Code proxy
   (`/api/commandcode/v1`), runs the passive LM Studio HTTP probe, and
   spawns/monitors the engine.
3. **Web UI** (`ui/`) — the React front end. It renders split-view chats,
   per-chat agent/trust controls, a virtualized chat stream with an LRU Markdown
   cache and batched session SSE events, a Subagents panel with per-machine
   model overrides in `state/subagent-models.json`, a pinned background workers
   dock, terminal (xterm), quotas, and settings screens. Built with Vite into
   static assets.
4. **OpenCode engine** — the upstream `opencode.exe` (v1.19.6) run as a
   subprocess. It performs the actual model work (free built-in models and any
   configured providers).
5. **Plugins** (`plugins/`) — engine plugins bundled with the app (policy
   enforcement, output sanitization, and the OpenCode Go key-pool router).
   Loaded by the engine at startup.

## Data flow

1. The Electron shell starts the server gateway.
2. The gateway binds the UI on `127.0.0.1:4097` and spawns the engine on
   `127.0.0.1:4096`.
3. The user's prompt goes from the UI → gateway → engine.
4. The engine talks to the selected provider (built-in free models, a cloud
   provider, or a local model endpoint) and streams the response back. Optional
   Command Code traffic passes through the gateway's loopback-only
   `/api/commandcode/v1` proxy; local LM Studio catalogs are probed over HTTP
   first so an offline server/daemon is never started by a CLI call.
5. The gateway writes logs to `logs\` and persists state/tokens to `data\state`
   (including local subagent model overrides in `state/subagent-models.json`).

## Process lifecycle

1. **Start** — the Electron shell launches the server gateway (spawning Node via
   Electron's embedded runtime in portable builds).
2. **Spawn** — the gateway starts the engine subprocess and waits until it is
   healthy on its port.
3. **Serve** — the gateway binds the UI/API on `127.0.0.1:4097` and proxies
   requests to the engine on `127.0.0.1:4096`.
4. **Shutdown** — closing the shell stops the engine subprocess and frees both
   ports; a restart picks up the persisted `data\state` and regenerates or
   reuses the token.

## Authentication

The gateway issues an HMAC-SHA256-signed auth cookie for the UI. The shared
secret is a 256-bit token persisted at `data\state\studio-token` (portable) or
`state\studio-token` (dev), generated once and compared with
`crypto.timingSafeEqual`. `STUDIO_AUTH_TOKEN` overrides it. The engine port and
the studio port are both loopback-only, so this token protects against
same-machine access from other local users/processes.

## Ports

| Port | Owner | Purpose |
| --- | --- | --- |
| `4096` | OpenCode engine | Model/provider API (`OPENCODE_PORT`). |
| `4097` | Server gateway | Web UI + studio API (`STUDIO_PORT`). |

Both are loopback-only (`127.0.0.1`) by default. See
[docs/CONFIGURATION.md](CONFIGURATION.md) for the matching environment
variables.

## Portable bundle layout

After packaging, the release ZIP extracts to:

```
Studio for OpenCode.exe
resources/
  studio/
    server/dist/        # gateway build
    ui/dist/            # static web UI
    engine/opencode.exe # bundled engine (not in git)
    plugins/            # engine plugins
    config/             # bundled templates (opencode.portable.json, ...)
    portable.json       # portable-mode marker
data/
  state/                # settings, state, studio-token
logs/                   # stdout/stderr + diagnostics
```

`data\` is user data and survives updates; everything under `resources\` is
read-only application content and is replaced on update.

## Build chain (from source)

1. `npm run install:all` — installs dependencies for `server`, `ui`, and
   `desktop`.
2. `npm run fetch:engine` — downloads the OpenCode engine binary via
   `scripts\fetch-engine.ps1` (the binary is not in git).
3. `npm run build` — compiles `server`, `ui`, and `desktop`.
4. `npm run release:win` — runs `scripts\build-portable-win.ps1` to assemble
   and smoke-test the portable folder and produce the ZIP.

## Extension points

- **Plugins** (`plugins/`) — engine plugins (policy enforcement and output
  sanitization) loaded by the engine at startup.
- **Custom providers** — add OpenAI-compatible endpoints via
  `config/custom-providers.json` (dev) or `data\state\custom-providers.json`
  (portable); see [docs/CONFIGURATION.md](CONFIGURATION.md).
- **Engine config** — the bundled `config/opencode.portable.json` template and
  `config/STUDIO_INSTRUCTIONS.portable.md` instructions shape engine behavior.
- **Skills** — the assistant reads skills from a configurable directory
  (`STUDIO_SKILLS_DIR`).

CI builds on `windows-latest` with Node.js 22. See
[docs/RELEASING.md](RELEASING.md) for the full release process.
