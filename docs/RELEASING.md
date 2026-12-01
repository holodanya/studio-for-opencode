# Releasing

This document describes how to cut and publish a release of
**Studio for OpenCode**.

## Overview

A release is a Windows x64 portable ZIP plus a SHA256 checksum file, published
on GitHub Releases as a pre-release (the project is in beta). The release asset
name follows the pattern:

```
Studio-for-OpenCode-<version>-win-x64-portable.zip
Studio-for-OpenCode-<version>-win-x64-portable.zip.sha256
```

The engine binary is **not** in git — it is fetched at build time and shipped
inside the ZIP.

## Prerequisites

- Windows 10/11 x64 with Node.js 22.
- Git access to <https://github.com/holodanya/studio-for-opencode>.
- The `gh` CLI authenticated, or the ability to publish a release via the web UI.

## Version bump

1. Decide the next version (e.g. `0.1.0-beta.2`). Follow semantic versioning
   with a `-beta.N` pre-release suffix while the project is in beta.
2. Update the `"version"` field in all four manifests to the same value:

   - `package.json` (root)
   - `server/package.json`
   - `ui/package.json`
   - `desktop/package.json`

   Add an entry to [docs/CHANGELOG.md](CHANGELOG.md) (Keep a Changelog format)
   under the new version heading.
3. Commit the version bump and changelog entry.

## Engine version bump

When upgrading the bundled OpenCode engine:

1. Update the engine version referenced by `scripts\fetch-engine.ps1` (and the
   engine version noted in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)).
2. Run the fetch step so the new binary is downloaded locally.
3. Note the engine version in the changelog entry.

## Build

From the repository root, run in order:

```powershell
npm run install:all   # or: npm ci in each package
npm run fetch:engine  # downloads the engine binary
npm run build         # server + ui + desktop
npm run release:win   # scripts/build-portable-win.ps1 -> portable ZIP
```

`npm run release:win` runs `scripts\build-portable-win.ps1`, which validates
required artifacts, packages the Electron shell, assembles the clean portable
directory (with a built-in security check that no secrets/tokens leak into the
bundle), runs a standalone smoke test, and produces the ZIP.

## Generate the SHA256

After the ZIP is produced:

```powershell
Get-FileHash .\Studio-for-OpenCode-0.1.0-beta.1-win-x64-portable.zip -Algorithm SHA256 | `
  ForEach-Object { "$($_.Hash.ToLower())  $($_.Path)" } | `
  Set-Content .\Studio-for-OpenCode-0.1.0-beta.1-win-x64-portable.zip.sha256
```

(Adjust the file name to the actual version.)

## Publish to GitHub Releases

```powershell
gh release create v0.1.0-beta.1 `
  .\Studio-for-OpenCode-0.1.0-beta.1-win-x64-portable.zip `
  .\Studio-for-OpenCode-0.1.0-beta.1-win-x64-portable.zip.sha256 `
  --title "Studio for OpenCode v0.1.0-beta.1" `
  --prerelease `
  --notes-file .\RELEASE_NOTES.md
```

Key points:

- Always pass `--prerelease` for beta releases.
- Attach **both** the ZIP and the `.sha256` file (exact names above).
- Tag with a leading `v` (`v0.1.0-beta.1`).
- Prefer `--notes-file` with release notes written to `RELEASE_NOTES.md` (or
  use `--notes` for a one-line message).

## CI workflow

The CI pipeline builds on `windows-latest` with Node.js 22 and runs:

- `npm --prefix server test` (42 tests)
- `npm --prefix ui test` (87 tests)
- `npm run typecheck`

CI must be green before a release is tagged and published. Optionally, CI can
also run the portable build and upload the ZIP as a release artifact.

## Post-release checks

1. Download the ZIP from Releases and verify the `.sha256` matches.
2. Extract to a clean folder and run `Studio for OpenCode.exe` to confirm it
   starts and the engine becomes healthy.
3. Confirm the security check in the build log reported zero forbidden files.

## Rollback a release

If a release is broken:

1. Delete the bad release and its tag:

   ```powershell
   gh release delete v0.1.0-beta.1 --yes
   git push --delete origin v0.1.0-beta.1
   ```

2. If needed, re-tag the previous good commit and publish it, or cut a patch
   version with the fix.
3. Point users to the previous working release; their `data\` backup lets them
   roll back locally (see [docs/UPDATE.md](UPDATE.md)).
