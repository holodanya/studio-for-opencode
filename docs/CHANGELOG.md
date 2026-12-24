# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Obsidian design system** (`ui/DESIGN_SYSTEM.md`, `ui/src/index.css`,
  `ui/src/lib/appearance.ts`): monochrome Obsidian theme, bundled Geist and
  JetBrains Mono fonts, improved dark contrast, and refined window chrome and
  tab grab areas.
- **High-refresh UI pipeline** (`ui/src/lib/chatVirtual.ts`,
  `ui/src/lib/markdownCache.ts`, `ui/src/lib/eventBatcher.ts`): virtualized chat
  stream (`@tanstack/react-virtual`), LRU Markdown cache, and batched session
  SSE events for smooth 120 Hz / 280 Hz displays.
- **Optional Command Code provider** (`server/src/commandCode.ts`,
  `server/src/commandCodeProxy.ts`, `plugins/commandcode.js`): CLI/browser login
  or Provider API key, GOAT model catalog synced through the local gateway,
  loopback-only `/api/commandcode/v1` proxy, live quota card (credits, 5-hour
  and weekly windows) when credentials exist, and optional `CMD_API_KEY`
  environment variable for the quota probe.
- **Subagents panel** (`ui/src/components/SubagentsPanel.tsx`,
  `ui/src/lib/subagentProviders.ts`): eight subagent roles (retired the legacy
  `nano-coder` role), connected-provider/model search, grouped assignment, and
  local per-machine overrides in `state/subagent-models.json`.
- **Background subagent reconciliation** (`ui/src/lib/subagentTelemetry.ts`,
  `ui/src/lib/subagentWatchdog.ts`): reconciled reports and late-stop
  protection for background subagents.
- **Passive local-model guard** (`server/src/lmsCompat.ts`,
  `server/tests/lmsPassiveGuard.test.mjs`): probes the LM Studio local
  server/daemon on `http://127.0.0.1:1234` over HTTP first and does not invoke
  its CLI while the server/daemon is offline, avoiding an accidental background
  service start.
- **Desktop rendering preferences** (`desktop/src/main.ts`): GPU rasterization,
  zero-copy, and smooth scrolling switches, plus an optional `studioRoot`
  desktop preference override.

## [0.1.0-beta.3] — 2026-12-05

### Added

- **Reworked ModelPicker** (`ui/src/components/ModelPicker.tsx`,
  `ui/src/lib/modelPicker.ts`): quick-access Recent & Pinned models, dynamic
  provider filter pills, collapsible provider accordions, trait-aware search
  (`thinking`, `vision`, `free`, `local`), keyboard navigation (`↑↓`/`↵`/`Esc`),
  and built-in loading/retry states.
- **Per-chat Tools & MCP Switcher** (`server/src/sessionPrefs.ts`,
  `ui/src/components/ChatToolsPicker.tsx`, `ui/src/lib/chatTools*.ts`): toggle
  built-in tool groups and MCP servers per chat directly from the TopBar and
  Split View with safe session reset verification.
- **Two-tier subagent presets** (`server/src/subagents.ts`,
  `ui/src/components/SubagentsPanel.tsx`): routes parallel `coder` to
  `DeepSeek V4.1 Flash (high)` and adds escalation-only `senior-coder`
  (`DeepSeek V4 Pro low`) alongside `architect`, `reviewer`, `explorer`, and
  `general`.
- **OpenCode Go multi-subscription key pool** (`server/src/opencodeGoPool.ts`,
  `server/src/opencodeGoProxy.ts`, `server/src/nanoGptFallback.ts`,
  `plugins/opencode-go-pool.js`, `ui/src/components/GoPoolPanel.tsx`):
  automatic failover on `401`/`402`/`429` and 99% quota threshold with per-model
  OpenAI/Anthropic/Google wire routing, optional NanoGPT subscription fallback
  when all Go keys are exhausted (`STUDIO_NANOGPT_FALLBACK=0` to opt out),
  active-key display in Quotas, and portable bundle packaging.
- **Per-chat Trust Mode** (`server/src/sessionTrust.ts`,
  `ui/src/components/ChatModeControls.tsx`): isolates `Ask`, `Auto-Review`, and
  `Full Access` per chat (and its subagent children) so split-view chats never
  leak permissions into each other.
- **Rolling background subagents & workers dock**
  (`ui/src/components/BackgroundWorkersDock.tsx`, `plugins/harness-hooks.js`,
  `ui/src/lib/subagentTelemetry.ts`): enables async `background: true`
  subagents by default, live pinned status dock with stop controls, and slow
  blocking-task diagnostics.

### Fixed

- **Clean-install & upgrade model-list disappearance** (`server/src/config.ts`,
  `server/src/index.ts`, `server/src/proxy.ts`, `ui/src/App.tsx`,
  `ui/src/lib/modelPicker.ts`, `ui/src/components/ModelPicker.tsx`,
  `desktop/src/main.ts`):
  - Only register `plugins/opencode-go-pool.js` in OpenCode config when the Go
    key pool is actually enabled with at least one key (eliminates the 40-90s
    first-boot `bun install` stall that caused `GET /provider` to time out on
    clean machines — cold `/provider` now responds in < 1s).
  - Sanitize stale or moved `file://` plugin URLs in `state/opencode.runtime.json`
    on startup and across portable updates, and automatically fall back to the
    portable runtime config in fresh non-portable git clones.
  - Protect read-only cold-init engine probes (`/provider`, `/provider/auth`,
    `/mcp`, `/config`, `/agent`) from upstream aborts so OpenCode 1.19.6
    `Instance.state()` is never poisoned with HTTP `499`.
  - Keep built-in free OpenCode models available even when `connected` is empty,
    retry provider loading on cold start even with zero projects, fall back to
    unscoped `/provider` on directory errors, auto-reset stale provider filters,
    and show a clickable Retry / Browse All control in `ModelPicker`.
- **Windows console window flash** (`scripts/Start-OpenCodeStudio.ps1`): start
  the detached Studio server with `ShowWindow=0`.
- **Engine reload stability** (`server/src/engineReload.ts`,
  `server/src/providers.ts`): serialized per-directory reloads, excluded root
  workspace instance from disposal, added post-settle verification, and added a
  10-minute removal grace for flapping local LM Studio catalog models.
- **OpenCode Go pool resilience**: HTTP `403` from upstream or usage endpoints
  never poisons the key pool cooldown, and concurrent key mutations during
  background quota refreshes are preserved without race overwrites.
- **SessionTrustApprover resilience**: non-OK reply responses release the
  request ID for retry, and session/request caches are bounded.

## [0.1.0-beta.2] — 2026-12-01

### Fixed

- Workspace path guard now canonicalizes Windows 8.3 short paths (`C:\Users\RUNNER~1\…`)
  before comparing against allowed roots, so `git worktree` operations no longer fail with
  `Path is outside allowed workspace roots`.
- Paths that do not exist yet are canonicalized from their deepest existing ancestor, so
  newly created files and project folders are no longer rejected on runners with a short
  `TEMP` path.
- Protected-project / secret-file deny checks now also run on the canonicalized path, so an
  8.3 alias or junction can no longer hide a protected segment.

### Changed

- Release workflow: creating a GitHub release is now idempotent — if the tag's release
  already exists, assets are re-uploaded with `--clobber` instead of failing.
- CI: the gitleaks secret scan runs on a Linux runner (the Windows asset for the pinned
  gitleaks version is only published as `.zip`, which the upstream action cannot download).
- Added a regression test covering 8.3 short paths in both directions.

## [0.1.0-beta.1] — 2026-12-01

First public beta of **Studio for OpenCode**.

### Added

- Portable Windows x64 desktop studio wrapping the OpenCode engine, distributed
  as a self-contained ZIP (no Node.js or Python required on the target machine).
- Built-in free OpenCode models enabled out of the box, with support for cloud
  providers (OpenAI, Anthropic, Google, Venice AI, OpenRouter) and local models
  (LM Studio and other local endpoints).
- Single-folder data layout: settings, sessions, and the auth token live in
  `data\state\`, logs in `logs\` next to the executable.
- Unified versioning (`0.1.0-beta.1`) across the project and its documentation.
- Sanitized public export: no personal configs, tokens, paths, or private
  provider settings in the repository or the release bundle.
- Update script (`scripts\Update-StudioForOpenCode.ps1`) for in-place upgrades
  that preserve `data\`.
- `scripts/fetch-engine.ps1` for downloading the OpenCode engine binary at
  build time, with hash verification of the downloaded archive.
- CI secret scanning with [gitleaks](https://github.com/gitleaks/gitleaks) to
  catch committed credentials before they reach the default branch.
- GitHub Actions CI on `windows-latest` with Node.js 22 (typecheck + server 42
  tests + UI 87 tests).
- Documentation set: install, update, configuration, architecture, releasing,
  security, contributing, roadmap, and third-party notices (EN + RU where
  applicable).
- MIT license for the project code and a third-party notices file.

### Changed

- Renamed the product to "Studio for OpenCode" (release asset, executable, and
  repository naming).
- Packaged the OpenCode engine (v1.19.6) inside the release ZIP; the binary is
  fetched at build time rather than committed to git.

### Fixed

- Build pipeline now rejects bundles that accidentally contain secrets or
  personal files (security check in `scripts\build-portable-win.ps1`).

### Security

- Studio and engine bind to `127.0.0.1` only.
- No telemetry; prompts are sent only to the provider the user configures.

[0.1.0-beta.3]: https://github.com/holodanya/studio-for-opencode/releases/tag/v0.1.0-beta.3
[0.1.0-beta.2]: https://github.com/holodanya/studio-for-opencode/releases/tag/v0.1.0-beta.2
[0.1.0-beta.1]: https://github.com/holodanya/studio-for-opencode/releases/tag/v0.1.0-beta.1
