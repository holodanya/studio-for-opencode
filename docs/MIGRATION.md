# Migrating from the old "OpenCode Studio" portable build

This guide is for users of an **earlier** portable build of this app — the one whose executable was `OpenCode Studio.exe` and whose folder was `OpenCode-Studio-Portable`. The app has since been renamed to **Studio for OpenCode** (`Studio for OpenCode.exe`, folder `Studio-for-OpenCode-Portable`). If you already run the new build, use [docs/UPDATE.md](UPDATE.md) instead.

## Who this is for

- You use the **portable ZIP** version of the app (not a source checkout).
- Your executable is named **`OpenCode Studio.exe`** (with a space).
- Your app folder is named **`OpenCode-Studio-Portable`**.
- Your settings, sessions, and tokens live in a **`data\` folder next to that executable**.

## Where your data lives

Everything worth keeping is inside the `data\` folder next to the executable. Its `data\state\` subfolder holds your settings, state, auth token, session preferences, and custom providers.

That `data\` folder is the **only** thing you need to carry over — everything else in the old folder (the old executable, the engine binary, the `resources\` templates) is replaced by the new build.

## Migration steps

1. **Close the old app completely.** Exit the window *and* make sure the tray icon is gone (right-click it → Quit). A running app can rewrite files while you copy them.
2. **Download the new ZIP and verify it.** Get `Studio-for-OpenCode-<version>-win-x64-portable.zip` from the [Releases](https://github.com/holodanya/studio-for-opencode/releases) page, download the matching `.sha256` file, and compare:

   ```powershell
   Get-FileHash .\Studio-for-OpenCode-<version>-win-x64-portable.zip -Algorithm SHA256
   ```

   If the hashes do not match, re-download the archive.
3. **Extract the ZIP into a NEW folder** — for example `D:\Apps\Studio-for-OpenCode-Portable`. Do not extract it on top of the old `OpenCode-Studio-Portable` folder.
4. **Copy the ENTIRE old `data\` folder into the new folder.** Copy the `data\` folder itself, so you end up with `D:\Apps\Studio-for-OpenCode-Portable\data\`. Merge/replace existing files when Windows asks.
5. **Run `Studio for OpenCode.exe`** from the new folder.
6. **Verify your setup.** Open **Settings** and confirm your providers are still listed, then check that your previous sessions are present.
7. **Keep the old folder as a backup.** Leave `OpenCode-Studio-Portable` in place for a few days as a fallback. Delete it only after you have verified the new build works for you.

## Warnings

- **Copy only the `data\` folder.** Never copy the old `OpenCode Studio.exe`, the old engine binary, or the old `resources\` folder into the new install — they are from an older build and will break the app. Use the files that come with the new ZIP.
- **Back up `data\` first.** Before copying, make a separate copy of the old `data\` folder somewhere safe (another drive, or a `.zip`). It is your only rollback if something goes wrong during the copy.
- **Do not delete the old folder until you have verified** that the new build starts correctly and shows your settings and sessions.
- **If the old `data\` folder is missing** (deleted, or never created), there is nothing to migrate: just extract the new ZIP and start fresh. The app recreates `data\` on first launch, but your old settings and sessions are gone for good — there is no way to recover them.
- **Close the app before copying.** An app that is still running (including in the tray) can overwrite the files you just copied.

Russian translation of this guide: [docs/MIGRATION.ru.md](MIGRATION.ru.md).
