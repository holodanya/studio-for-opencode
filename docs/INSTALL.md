# Installation

This guide walks a non-technical user through installing **Studio for OpenCode**
on Windows 10/11 (64-bit). The app is portable: there is no installer and
nothing is written to the registry.

## 1. Download the ZIP

1. Open the
   [Releases](https://github.com/holodanya/studio-for-opencode/releases)
   page.
2. Find the latest release (`0.1.0-beta.1`) and expand **Assets**.
3. Download the ZIP asset:
   `Studio-for-OpenCode-0.1.0-beta.1-win-x64-portable.zip`
4. Download the checksum file next to it:
   `Studio-for-OpenCode-0.1.0-beta.1-win-x64-portable.zip.sha256`

> Download the **ZIP from GitHub Releases**, not the green "Code" button — the
> "Code" button only downloads the source code, not the ready-to-run app.

## 2. Verify the download (SHA256)

Verifying the hash confirms the file was not corrupted or tampered with.

1. Open PowerShell (Start menu → type `PowerShell`).
2. Move to your Downloads folder and run:

   ```powershell
   Get-FileHash .\Studio-for-OpenCode-0.1.0-beta.1-win-x64-portable.zip -Algorithm SHA256
   ```

3. Open the `.sha256` file in Notepad and compare the value.

   - **Match** → continue.
   - **No match** → delete the ZIP and download it again.

## 3. Extract the ZIP

1. Right-click the ZIP → **Extract All…**.
2. Choose a destination folder you can remember, for example `D:\Apps`.
   The ZIP unpacks into a `Studio-for-OpenCode-Portable` folder inside it, so
   you get `D:\Apps\Studio-for-OpenCode-Portable\Studio for OpenCode.exe`.
   Always extract into the **parent** of the app folder — never into an
   existing app folder.
3. Avoid extracting into a folder synced by OneDrive or Dropbox if you can;
   cloud sync can interfere with the app's files. Also avoid `Program Files`
   and `Program Files (x86)` — Windows protects them, and the app may not be
   able to write its `data` folder there.

The `Studio-for-OpenCode-Portable` folder will contain `Studio for OpenCode.exe`,
a `resources\` folder (bundled templates), a `docs\` folder (install and update
guides), a `licenses\` folder (license texts and third-party notices), and
(after first run) a `data\` folder for your settings.

> **Updating later?** Extract the new ZIP into the same **parent** folder
> (`D:\Apps`) and choose "Replace the files in the destination" when Windows
> asks. Extracting inside the app folder creates a nested
> `Studio-for-OpenCode-Portable\Studio-for-OpenCode-Portable` folder and leaves
> the old files in place, so nothing is actually updated. See
> [docs/UPDATE.md](UPDATE.md).

## 4. Run the app

Double-click `Studio for OpenCode.exe`.

### Windows SmartScreen note (unsigned beta)

This beta is **not digitally signed**, so Windows may show a blue SmartScreen
warning ("Windows protected your PC"). This is expected for an unsigned beta.

- Click **More info** → **Run anyway**.
- Only do this if you downloaded the ZIP from the official GitHub Releases page
  and the SHA256 hash matched.

## 5. First run

- The app starts its local studio and the OpenCode engine on `127.0.0.1`
  (ports `4096` and `4097`).
- Built-in free OpenCode models are selected automatically — no API key is
  needed to start.
- To use your own provider or a local model, see
  [docs/CONFIGURATION.md](CONFIGURATION.md).

## Uninstall / deleting your data

There is no uninstaller because there is nothing installed system-wide:

1. Close the app.
2. Delete the entire app folder.

That removes the app **and** your settings, sessions, and logs. If you want to
keep your data, copy the `data\` folder somewhere else first.

## Next steps

- [Update an existing install](UPDATE.md)
- [Configure providers and local models](CONFIGURATION.md)
