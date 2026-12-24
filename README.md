# Studio for OpenCode

[![CI](https://github.com/holodanya/studio-for-opencode/actions/workflows/ci.yml/badge.svg)](https://github.com/holodanya/studio-for-opencode/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/holodanya/studio-for-opencode?include_prereleases&label=beta)](https://github.com/holodanya/studio-for-opencode/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**English** · [Русский](README.ru.md)

> **⚠️ BETA / WORK IN PROGRESS.** Version `0.1.0-beta.3` (2026-12-05) is an early,
> incomplete beta. Expect rough edges, missing features, and occasional
> instability. Do not rely on it for critical work without regular backups.

> **⚠️ Breaking changes.** Beta releases may change settings, on-disk data
> layout, or the update procedure without notice. **Always back up your
> `data` folder before updating.** Breaking changes are recorded in
> [docs/CHANGELOG.md](docs/CHANGELOG.md).

> **Unofficial.** Studio for OpenCode is an independent, community-built
> project. It is **not** affiliated with, endorsed by, or sponsored by
> OpenCode, Anomaly, LM Studio, or any other vendor mentioned in these docs.

---

**Studio for OpenCode** is a portable desktop studio that wraps the
[OpenCode](https://github.com/anomalyco/opencode) engine in a clean, local
desktop experience. It runs entirely on your own Windows PC, works out of the
box with built-in free models (no API keys required), and keeps all of your
data in a single folder that you can back up, move, or delete at any time.

## Who it's for

- Developers who want a local, private coding assistant on Windows.
- People who like OpenCode but want a ready-to-run desktop app with no setup.
- Users who prefer portable apps that don't scatter files across the system.

## Features

- **Portable** — extract anywhere and run; no installer, no registry changes.
- **Zero dependencies** — the portable build needs no Node.js or Python.
- **Built-in free models** — works immediately with free OpenCode models.
- **Bring your own provider** — connect OpenAI, Anthropic, Google, Venice AI,
  OpenRouter, OpenCode Go, optional Command Code, or local models via LM Studio /
  OpenAI-compatible endpoints (see [docs/CONFIGURATION.md](docs/CONFIGURATION.md)).
- **Optional Command Code provider** — sign in with CLI/browser login or a
  Provider API key; models sync through the local gateway and route via the
  loopback-only `/api/commandcode/v1` proxy, with a live quota card
  (credits, 5-hour and weekly windows) when credentials are present.
- **High-refresh UI** — a virtualized chat stream, LRU Markdown cache, and
  batched session SSE events keep the interface smooth on 120 Hz / 280 Hz
  displays.
- **Subagent control** — eight subagent roles with a Subagents panel for
  searching connected providers/models, grouped assignment, and local
  per-machine overrides in `state/subagent-models.json`; background subagent
  reports are reconciled with late-stop protection.
- **Passive local-model guard** — Studio probes the LM Studio local
  server/daemon on `http://127.0.0.1:1234` over HTTP first and never invokes its
  CLI while the server/daemon is offline, avoiding an accidental background
  service start.
- **Obsidian design system** — monochrome Obsidian theme with bundled Geist and
  JetBrains Mono fonts, improved dark contrast, and refined window chrome and
  tab grab areas.
- **Desktop smoothness** — GPU rasterization, zero-copy uploads, and smooth
  scrolling flags, plus an optional `studioRoot` desktop preference override.
- **OpenCode Go multi-subscription failover** — add multiple OpenCode Go keys
  for automatic failover on rate limits or quota thresholds, with per-model
  OpenAI/Anthropic/Google wire routing.
- **Split view & per-chat Trust Mode** — run side-by-side chats where each chat
  keeps its own agent mode (`Orchestrator` / `Build` / `Plan`) and isolated
  access level (`Ask` / `Auto-Review` / `Full Access`).
- **Background subagents & live Workers Dock** — dispatch parallel background
  subagents without blocking the main chat and monitor or stop them from a
  compact status dock.
- **Idle-safe engine reloads** — config and model catalog updates wait until
  active turns and subagents finish before refreshing instances.
- **Local by default** — prompts go only to the provider you configure; local
  models never leave your machine.
- **Single data folder** — settings, sessions, and tokens live in `data\`
  next to the executable.

## Requirements

- Windows 10 or 11, 64-bit (x64).
- ~500 MB of free disk space (the engine binary is ~213 MB).
- Internet access is optional: it's only needed to download the app or talk to
  cloud model providers. Local models work fully offline.
- **No Node.js or Python required** for the portable build. Node.js 22 is only
  needed if you build from source.

## Quick start

1. Go to the
   [Releases](https://github.com/holodanya/studio-for-opencode/releases)
   page and download the **ZIP** asset:
   `Studio-for-OpenCode-0.1.0-beta.3-win-x64-portable.zip`
   (not the green "Code" button).
2. Download the matching `.sha256` file.
3. Verify the download (PowerShell):

   ```powershell
   Get-FileHash .\Studio-for-OpenCode-0.1.0-beta.3-win-x64-portable.zip -Algorithm SHA256
   ```

   Compare the output to the hash in the `.sha256` file. If it doesn't match,
   re-download.
4. Extract the ZIP to any folder (for example `D:\Apps`) — it unpacks into a
   `Studio-for-OpenCode-Portable` folder, so you get
   `D:\Apps\Studio-for-OpenCode-Portable\Studio for OpenCode.exe`.
5. Run `Studio for OpenCode.exe` from that folder.

See [docs/INSTALL.md](docs/INSTALL.md) for detailed, step-by-step
instructions, including the Windows SmartScreen note for the unsigned beta.

## Updating an existing portable install

1. Close the app completely.
2. Back up your `data` folder (copy it somewhere safe).
3. **Recommended:** run the bundled update script from the app folder (the
   bundle root, next to `Studio for OpenCode.exe`):

   ```powershell
   .\Update-StudioForOpenCode.ps1 -ZipPath <path-to-new-zip>
   ```

   It verifies the ZIP hash, backs up `data\`, and replaces the app files in
   place while leaving `data\` untouched.
4. **Manual alternative:** extract the new ZIP into the **PARENT** folder that
   contains `Studio-for-OpenCode-Portable` — one level *above* the app folder —
   and choose "Replace the files in the destination" when Windows asks. Do
   **not** extract inside the app folder: that creates a nested
   `Studio-for-OpenCode-Portable\Studio-for-OpenCode-Portable` folder and
   leaves the old files in place, so nothing is actually updated. Do not delete
   the old folder, and do not copy only the `.exe` into a fresh folder.

The portable ZIP also ships the `docs\` folder (install and update guides) and
the `licenses\` folder (license texts and third-party notices).

Settings and sessions are preserved as long as the `data` folder is not
deleted. See [docs/UPDATE.md](docs/UPDATE.md) for the full procedure,
backup/restore, and rollback.

Coming from the old OpenCode Studio portable? See [docs/MIGRATION.md](docs/MIGRATION.md) — copy your old data folder into the new one.

## Where your data lives

| What | Location |
| --- | --- |
| Settings, state, tokens | `data\state\` next to `Studio for OpenCode.exe` |
| Auth token | `data\state\studio-token` |
| Logs | `logs\` next to the executable |
| Bundled templates | `resources\` (read-only, replaced on update) |

- **Back up:** copy the `data\` folder.
- **Delete everything:** close the app and delete the whole app folder — there
  is nothing else to uninstall.

## Setting up providers / local models

Studio for OpenCode supports cloud providers (OpenAI, Anthropic, Google,
Venice AI, OpenRouter, and more) and local models (LM Studio and other local
endpoints). See [docs/CONFIGURATION.md](docs/CONFIGURATION.md) for every
config file, environment variable, and port, and use the
`config/custom-providers.example.json` template as a starting point for custom
providers.

## Privacy

- **No telemetry.** The app does not phone home.
- **No cloud account required.** Everything runs locally.
- Prompts are sent **only** to the provider you configure. Local models stay
  entirely on your machine.
- Your auth token is stored locally in `data\state\studio-token`; logs are
  written to `logs\` next to the executable.

## Troubleshooting / FAQ

**Windows SmartScreen warns about the app.** This is expected for an unsigned
beta. See [docs/INSTALL.md](docs/INSTALL.md) for how to proceed safely.

**The app won't start / a port is in use.** Check `logs\` for errors and make
sure ports `4096`/`4097` are free on `127.0.0.1`.

**The engine is missing.** The engine binary lives in `resources\studio\engine\`.
Re-download the ZIP from Releases and extract it into the parent folder of your
install, choosing "Replace the files in the destination".

**The UI is blank.** Refresh (Ctrl+R) or restart the app; if it persists,
check `logs\` for errors.

**I updated and lost my settings.** You likely extracted the ZIP into a fresh
folder — or into the app folder itself, which creates a nested
`Studio-for-OpenCode-Portable\Studio-for-OpenCode-Portable` folder — instead of
replacing the old files. Restore your `data` backup — see
[docs/UPDATE.md](docs/UPDATE.md).

**Where do I put my API key?** In Settings → Providers inside the app, or via
the configuration files described in
[docs/CONFIGURATION.md](docs/CONFIGURATION.md).

## Known limitations

- Windows only (no macOS or Linux build yet).
- The beta is **unsigned**, so Windows may show SmartScreen warnings.
- The engine binary makes the download large (~213 MB).
- Beta quality: expect missing features and occasional bugs.

See [docs/ROADMAP.md](docs/ROADMAP.md) for the full list and upcoming work.

## Roadmap

Highlights: code signing, signed automatic updates, a macOS build, completing
the rename, and opt-in (never silent) telemetry. See
[docs/ROADMAP.md](docs/ROADMAP.md).

## Reporting bugs & security issues

- **Bugs:** open an issue on the
  [issue tracker](https://github.com/holodanya/studio-for-opencode/issues).
- **Security:** use GitHub Security Advisories (see
  [docs/SECURITY.md](docs/SECURITY.md)). Do not email or post secrets.

## Contributing

See [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) for the Windows + Node.js 22
dev setup, build commands, and test instructions.

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the component breakdown
and data flow.

## License

This project's code is MIT licensed — see [LICENSE](LICENSE). Third-party
components are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
The bundled OpenCode engine is MIT licensed and is © its respective
contributors (see <https://github.com/anomalyco/opencode>).

---

**Documentation:** [Install](docs/INSTALL.md) ·
[Update](docs/UPDATE.md) · [Configuration](docs/CONFIGURATION.md) ·
[Architecture](docs/ARCHITECTURE.md) · [Releasing](docs/RELEASING.md) ·
[Security](docs/SECURITY.md) · [Contributing](docs/CONTRIBUTING.md) ·
[Changelog](docs/CHANGELOG.md) · [Roadmap](docs/ROADMAP.md) ·
[Русский](README.ru.md)
