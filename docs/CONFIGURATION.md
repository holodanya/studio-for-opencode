# Configuration

This document describes every configuration file, environment variable, port,
and provider option for **Studio for OpenCode**.

## Where things live (portable layout)

In a portable install, everything is relative to the folder containing
`Studio for OpenCode.exe`:

| Path | Purpose |
| --- | --- |
| `data\state\` | Settings, app state, and tokens (user data). |
| `data\state\studio-token` | The local auth token used by the studio. |
| `data\state\session-prefs.json` | Per-chat preferences (agent mode, isolated Trust Mode, selected model). |
| `data\state\opencode-go-pool.json` | Optional OpenCode Go multi-subscription key pool (masked in UI). |
| `data\state\subagent-models.json` | Local per-machine model overrides for subagent roles. |
| `logs\` | Studio and engine logs. |
| `resources\studio\config\` | Bundled config templates (read-only, replaced on update). |
| `resources\studio\engine\opencode.exe` | The bundled OpenCode engine binary. |
| `resources\studio\plugins\` | Bundled engine plugins. |

Do not edit files inside `resources\` — they are replaced on update. Everything
you customize should live under `data\` or in your own provider files.

## Configuration files

### `config/opencode.portable.json`

The engine configuration template that ships inside `resources\studio\config\`.
It sets the default agent, disables engine auto-update and sharing, and applies
a default permission policy (e.g. denying reads of `.env`, private keys, and
destructive shell commands). Treat it as a starting point, not as your personal
config.

### `config/STUDIO_INSTRUCTIONS.portable.md`

The studio instruction template that ships alongside the engine config. It
contains the baseline behavioral guidelines used by the assistant.

### `config/custom-providers.example.json`

An example template for adding your own model providers. Copy it, rename it,
and adjust the endpoints/models to match the provider you want to connect. See
"Providers" below.

## Environment variables

These are honored by the studio/server process. They are set automatically by
the app in portable mode; you only need them when running the server manually
or from source.

| Variable | Default | Purpose |
| --- | --- | --- |
| `STUDIO_PORT` | `4097` | Port the studio gateway/web UI listens on. |
| `OPENCODE_PORT` | `4096` | Port the OpenCode engine listens on. |
| `OPENCODE_HOST` | `127.0.0.1` | Host the engine binds to. |
| `STUDIO_STATE_DIR` | `<app>\data\state` (portable) / `state` (dev) | Settings, state, and token directory. |
| `STUDIO_PORTABLE` | unset | Set to `1` for single-folder portable mode. |
| `OPENCODE_BIN` | `<app>\resources\studio\engine\opencode.exe` | Path to the engine binary. |
| `OPENCODE_CONFIG` | bundled `opencode.portable.json` | Path to the engine config file. |
| `STUDIO_AUTH_TOKEN` | auto-generated | Overrides the studio auth token (advanced). |
| `STUDIO_PROJECTS_ROOT` | `Documents\OpenCode Projects` | Root folder for managed projects. |
| `STUDIO_NO_SPAWN_ENGINE` | unset | Set to `1` to attach to an already-running engine. |
| `STUDIO_BACKGROUND_SUBAGENTS` | `1` (enabled) | Set to `0` to disable async `background: true` subagents. |
| `STUDIO_NANOGPT_FALLBACK` | `1` (enabled) | Set to `0` to disable NanoGPT subscription fallback when OpenCode Go keys are exhausted. |
| `CMD_API_KEY` | unset | Optional Command Code API key used only for the live quota probe when no stored credential exists. |
| `STUDIO_MEMORY_DIR` | `%USERPROFILE%\\.local\\share\\opencode-memory` | Optional path to a local memory store directory (memory.db). |

Advanced/optional (voice, queue, skills, Tailscale, peers): `STUDIO_SKILLS_DIR`,
`STUDIO_RTK_PATH`, `STUDIO_CONTEXT_MODE_DIR`, `STUDIO_QUEUE_DIR`,
`STUDIO_TAILSCALE_IP`, `STUDIO_MACHINE_NAME`, `STUDIO_PEER_NAME`,
`STUDIO_PEER_URL`, `STUDIO_PEER_TOKEN`, `STUDIO_WHISPER_BIN`,
`STUDIO_FFMPEG_BIN`, `STUDIO_WHISPER_MODEL`, `LM_API_TOKEN`.

## Ports

- **4096** — the OpenCode engine (`OPENCODE_PORT`).
- **4097** — the studio gateway/web UI (`STUDIO_PORT`).

Both bind to `127.0.0.1` (loopback only) so they are not reachable from other
machines on your network. If a port is in use, set the corresponding environment
variable to a free port and restart the app.

## Providers

Studio for OpenCode ships with built-in free OpenCode models enabled by default.
You can add other providers from the app (Settings → Providers) or by writing a
provider configuration file:

- **Cloud:** OpenAI, Anthropic, Google, Venice AI, OpenRouter, and any
  OpenAI-compatible provider (a `baseURL` + models list).
- **Local:** LM Studio and any OpenAI-compatible local endpoint
  (`http://127.0.0.1:1234/v1`, Ollama, etc.) — prompts and responses never
  leave your machine.

For custom providers, start from the
[`config/custom-providers.example.json`](../config/custom-providers.example.json)
template. Copy it to `custom-providers.json` and edit it:

- **Dev (from source):** `config/custom-providers.json`.
- **Portable:** `data\state\custom-providers.json`.

Each entry is an OpenAI-compatible provider definition (`npm`, `name`,
`options.baseURL`, `whitelist`, and `models`). Set the base URL, optional API
key, and model list to match the endpoint. The app also writes this file when
you add a provider from **Settings → Providers**.

### OpenCode Go multi-subscription key pool

Open **Settings → Providers → OpenCode Go** to add a second (or additional)
subscription key. Adding two or more keys automatically enables local failover:

- Requests route through the gateway's local proxy (`/api/opencode-go/*`),
  preserving each model's native wire path (`/openai/v1`, `/anthropic/v1`,
  `/google/v1beta`) and auth header (`Authorization`, `x-api-key`, or
  `x-goog-api-key`).
- On `401`, `402`, or `429` (or when a key's quota window reaches 99%), the
  proxy marks that key in cooldown and retries with the next healthy key before
  sending response bytes. HTTP `403` is retried with the next key without
  poisoning the pool cooldown.
- Keys are stored locally in `data\state\opencode-go-pool.json` (portable) or
  `state\opencode-go-pool.json` (dev) and are always masked in API/UI responses.
- **NanoGPT subscription fallback:** if every pooled OpenCode Go key is
  exhausted (`401`/`402`/`429`) or Go is unreachable, and a `nano-gpt` key is
  configured in OpenCode's auth store, the proxy replays OpenAI chat
  (`/v1legacy/chat/completions`) and Anthropic messages (`/v1/messages`) once
  against the equivalent NanoGPT subscription model (tagged with
  `x-studio-fallback: nano-gpt`). HTTP `403` never falls back. Set
  `STUDIO_NANOGPT_FALLBACK=0` to disable.

### Command Code (optional)

Command Code is an opt-in provider configured from **Settings → Providers**:

- Sign in with CLI/browser login (opens the provider's CLI `login` flow) or
  paste a Provider API key. Credentials are stored in the OpenCode auth store
  for the `commandcode` provider; keys are never written to the repository or
  logs.
- Model catalog sync runs through the local gateway:
  `POST /api/studio/commandcode/sync` (login: `POST /api/studio/commandcode/login`)
  and caches the compatible GOAT model list in
  `data\state\commandcode-models.json` (portable) or
  `state\commandcode-models.json` (dev).
- Inference routes through the gateway's loopback-only proxy at
  `/api/commandcode/v1` (non-loopback requests are rejected with `403`).
- When credentials exist, Studio shows a live quota card with credits and the
  5-hour / weekly quota windows. Set `CMD_API_KEY` to let the quota probe use an
  API key when no stored credential is available.

### Local LM Studio behavior

Studio probes the LM Studio local server/daemon at `http://127.0.0.1:1234` over
HTTP first. If the local server/daemon is offline, Studio does **not** invoke
its CLI, so the probe never auto-starts a background service. Local model
catalogs refresh automatically once the server/daemon comes online.

### Subagent model overrides

The Subagents panel assigns models per role from connected providers. Local
overrides are stored in `data\state\subagent-models.json` (portable) or
`state\subagent-models.json` (dev) as a role-to-model map, so each machine can
keep its own assignments without touching bundled config.

### Desktop preferences

In `studio-desktop-prefs.json` inside the desktop app's user-data folder, the
optional `studioRoot` string points the shell at a portable install root. The
desktop shell enables GPU rasterization, zero-copy uploads, and smooth
scrolling by default for high-refresh displays.

## Engine binary placement

- The OpenCode engine (`opencode.exe`, v1.19.6) is **not** stored in git.
- For the portable release it is placed at
  `resources\studio\engine\opencode.exe` inside the bundle.
- When building from source, `scripts\fetch-engine.ps1` downloads it into the
  repo's `engine\` folder; the build then packages it into the bundle.
- `OPENCODE_BIN` overrides the binary location at runtime.

## Backup and restore

Everything you own lives in the `data\` folder (and, in dev, the `state\`
folder at the repo root): settings, projects, and the `studio-token`. To back
up, copy `data\` to a safe location. To restore, copy it back while the app is
closed. The update script
([`scripts\Update-StudioForOpenCode.ps1`](../scripts/Update-StudioForOpenCode.ps1))
backs up `data\` before every upgrade and never deletes it.

## Troubleshooting

- **App won't start / engine unhealthy** — the engine binary may be missing
  when building from source; run `npm run fetch:engine` to download it.
- **Port already in use** — another app holds `4096` or `4097`; set
  `OPENCODE_PORT` / `STUDIO_PORT` to free ports and restart.
- **Bad config** — a malformed `custom-providers.json` or engine config breaks
  startup. Validate it is well-formed JSON and matches the
  `config/custom-providers.example.json` schema; fix or delete it and restart.
- **Locked out / lost token** — the token is `data\state\studio-token`
  (portable) or `state\studio-token` (dev). Removing it regenerates a fresh
  token on next start, but also invalidates any open UI session.
- **No models listed** — check the provider is online and its `baseURL` and
  `whitelist`/`models` are correct.

## Security notes

- The studio and engine bind to `127.0.0.1` only — do **not** change them to
  `0.0.0.0` unless you understand the risk.
- The auth token lives in `data\state\studio-token`; treat it as a secret and
  never share it or commit it.
- Prompts are sent only to the provider you configure. Local providers (LM
  Studio, etc.) keep everything on your machine.
- Logs in `logs\` may contain diagnostic data; don't post them publicly without
  reviewing them.
