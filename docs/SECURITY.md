# Security Policy

## Supported versions

Only the latest release is supported with security fixes. While the project is
in beta, this means the latest `0.1.0-beta.x` release only. Older beta releases
are not supported and should be upgraded.

| Version | Supported |
| --- | --- |
| `0.1.0-beta.3` (latest) | ✅ |
| `0.1.0-beta.2` | ❌ |
| `0.1.0-beta.1` | ❌ |
| any older release | ❌ |

## Reporting a vulnerability

**Do not report security issues in public issues, discussions, or chats.**

Report vulnerabilities privately using
[GitHub Security Advisories](https://github.com/holodanya/studio-for-opencode/security/advisories/new)
on the repository.

- Provide a clear description, affected version, and reproduction steps.
- Do **not** include live secrets, tokens, or real user data in the report.
- We do not publish a personal email address for security reports; use the
  Security Advisories channel only.

You can expect:

1. An acknowledgement within a few days.
2. A proposed fix and, for beta releases, a new beta release with the fix.
3. Credit in the changelog if you wish (opt-in).

## Scope

In scope for security fixes:

- The Studio desktop shell (`desktop/`), the gateway server (`server/`), the
  web UI (`ui/`), and the bundled engine plugins (`plugins/`).
- Configuration templates and the portable build/update scripts.

Out of scope: the upstream OpenCode engine binary itself (report those to its
own project) and any third-party provider service.

## Threat model basics

Studio for OpenCode is a **local** desktop application. It is not a multi-user
service and does not expose anything to the internet.

- The studio gateway (`127.0.0.1:4097`) and engine (`127.0.0.1:4096`) bind to
  loopback only, so they are reachable only from the local machine.
- Anyone who can run processes as your Windows user can access the running app
  and its `data\` folder. Protect your Windows user account accordingly.
- Prompts and responses are sent only to the provider you configure. A cloud
  provider processes them on its servers; a local provider keeps them on your
  machine. Choose providers you trust.
- Provider API keys are stored on your machine (provider auth files under your
  user profile). Anyone with filesystem access to your account can read them.
- **Per-chat Trust Mode isolation.** Trust levels (`Ask`, `Auto-Review`, `Full
  Access`) are scoped per chat in `data\state\session-prefs.json` and enforced
  by the gateway's `SessionTrustApprover`, so enabling `Full Access` in one
  split-view chat does not weaken permission prompts in other open chats.
- **Untrusted projects.** Opening a project you did not write runs its tooling
  under the assistant's permissions. Review the permission policy in
  `config/opencode.portable.json` and treat cloned or downloaded projects as
  untrusted.

## Local token

The studio uses a local auth token stored at `data\state\studio-token`.

- Treat it as a secret: never share, paste, or commit it.
- It is stored on disk in plain text in your `data\` folder. Anyone with
  filesystem access to that folder can read it, so keep the folder private.
- Protect `data/state/studio-token` (and the surrounding `data\` folder) with
  your operating system's file permissions: keep it readable only by your own
  Windows user account and do not copy it into shared or synced locations.

## Logging

- The studio gateway logs **engine lifecycle events only** (startup, shutdown,
  restarts, health/status transitions) and does not log prompt content or model
  responses.
- API keys and other provider secrets are **never written to logs**. Still,
  review log files before sharing them publicly, as they may contain local
  diagnostics and paths.

## What is NOT encrypted

Be aware that the following are stored in plain text on disk:

- The auth token (`data\state\studio-token`).
- OpenCode Go key pool entries (`data\state\opencode-go-pool.json`), when
  multi-subscription failover is configured.
- Application settings and per-chat preferences under `data\state\`.
- Logs under `logs\`.

No full-disk encryption is performed by the app itself. If you need encryption
at rest, use your operating system's disk encryption (e.g. BitLocker) and keep
the app folder in a location only your user account can access.

## Other recommendations

- Download the app only from the official GitHub Releases page and verify the
  SHA256 hash (see [docs/INSTALL.md](INSTALL.md)).
- Do not bind the studio or engine to `0.0.0.0`.
- Review log files before sharing them publicly; they may contain diagnostics.
