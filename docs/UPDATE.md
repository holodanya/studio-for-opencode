# Updating Studio for OpenCode

This guide covers updating an existing portable install. The golden rule:

**never delete your `data` folder and never extract into a fresh folder while
copying only the `.exe`.**

Using the **pre-rename** portable build (the old OpenCode Studio.exe)? See [docs/MIGRATION.md](MIGRATION.md) for the one-time data migration.

## What survives an update

- Your settings, sessions, and provider configuration (stored in `data\state`).
- Your auth token (`data\state\studio-token`).
- The `data\` folder and its contents.

What is replaced on update:

- The application files, `resources\` templates, and the engine binary — these
  are overwritten by the new version.

## Before you update

1. **Close the app completely.** (Check the system tray; make sure it's gone.)
2. **Back up `data\`.** Copy the whole `data\` folder to a safe location
   (e.g. a different drive or a `.zip`). This is your rollback safety net.

## Method A — Script update (recommended)

### End user (portable bundle)

The portable ZIP ships the update script in the bundle root, next to
`Studio for OpenCode.exe`.

1. Download the new ZIP from Releases and verify the SHA256.
2. Close the app completely (check the system tray).
3. Open PowerShell **in your install folder** — the bundle root, the one that
   contains `Studio for OpenCode.exe` and `Update-StudioForOpenCode.ps1`.
4. Run the update script, pointing it at the new ZIP:

   ```powershell
   .\Update-StudioForOpenCode.ps1 -ZipPath "<path-to-the-new-zip>"
   ```

   Replace the path with the path to the ZIP you downloaded. The script
   verifies the hash (if a `.sha256` sidecar is present), backs up your `data`
   folder automatically, and copies the new files over your existing folder
   while leaving `data\` untouched.
5. Run `Studio for OpenCode.exe` again.

### Developer (source repository)

If you work from a checkout of the source repository, the same script lives in
the `scripts\` folder:

```powershell
.\scripts\Update-StudioForOpenCode.ps1 -ZipPath "<path-to-the-new-zip>"
```

If the script is pointed at the wrong folder it stops with an error instead of
writing files into the wrong place: `-InstallDir` must be the folder that
contains `Studio for OpenCode.exe` (the `Studio-for-OpenCode-Portable` folder,
not its parent). Pointing `-InstallDir` at the parent is fine — the script then
auto-detects the single subfolder that contains the exe.

## Method B — Manual update

1. Download the new ZIP and its `.sha256` from
   [Releases](https://github.com/holodanya/studio-for-opencode/releases).
2. Verify the SHA256 hash (see [docs/INSTALL.md](INSTALL.md)).
3. Extract the new ZIP into the **PARENT** folder that contains
   `Studio-for-OpenCode-Portable` — one level **above** the app folder, not
   into the app folder itself.
   - When Windows asks whether to replace existing files, choose
     **"Replace the files in the destination"** (merge).
   - **Do not** delete the old folder first.
   - **Do not** extract to a new empty folder and copy only the `.exe`.
   - **Do not** extract inside the app folder: that creates a nested
     `Studio-for-OpenCode-Portable\Studio-for-OpenCode-Portable` folder and
     leaves the old files in place, so the app is never actually updated.
4. Run `Studio for OpenCode.exe` again.

Because `data\` was never deleted, your settings and sessions are preserved.

## Rollback

If a new version misbehaves:

1. Close the app.
2. Re-download the **previous** version's ZIP from the Releases page.
3. Extract it into the same PARENT folder (same method as above) and choose
   "Replace the files in the destination" when Windows asks.
4. If settings were damaged, restore your `data\` backup: close the app, then
   replace the current `data\` folder with your backup copy.

## Common mistakes

- **Extracting the ZIP into the app folder itself** — this creates a nested
  `Studio-for-OpenCode-Portable\Studio-for-OpenCode-Portable` folder and leaves
  the old files in place, so the app is never updated. Extract into the PARENT
  folder that contains `Studio-for-OpenCode-Portable` and choose "Replace the
  files in the destination" (merge).
- **Extracting to a new folder and copying only the `.exe`** — this loses the
  `resources\` templates and breaks the app. Always extract the whole ZIP.
- **Deleting the folder before extracting** — this deletes `data\` and all your
  settings. Never delete the folder; overwrite it.
- **Skipping the backup** — always back up `data\` first; it takes seconds and
  is your only guaranteed rollback.
