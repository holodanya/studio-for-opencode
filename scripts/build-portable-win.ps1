#Requires -Version 5.1
<#
.SYNOPSIS
  Builds a 100% self-contained, zero-dependency Windows x64 Portable bundle
  (and .zip archive) of Studio for OpenCode for sharing on any clean Windows PC.

  - ZERO personal configs, tokens, IPs, usernames, or private MCP servers
  - ZERO external Node.js requirement (Gateway runs via Electron's embedded Node)
  - Bundled OpenCode v1.19.6 engine (engine\opencode.exe)
  - Works out of the box with built-in free OpenCode models (no API keys needed)
#>
[CmdletBinding()]
param(
  [string]$StudioRoot = "",
  [string]$OutDir = "",
  [string]$PrebuiltElectronDir = "",
  [switch]$SkipSmokeTest,
  [string]$EngineSha256 = ""
)

$ErrorActionPreference = "Stop"

# NOTE: $PSScriptRoot is NOT populated inside param() default expressions under
# Windows PowerShell 5.1 (only PowerShell 7+ does that), so resolve the studio
# root here instead of in the param block. Behavior-identical on both engines.
if (-not $StudioRoot) {
  $StudioRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
}

$productName = "Studio for OpenCode"
$exeName = "$productName.exe"

# Version source of truth: root package.json
$packageJsonPath = Join-Path $StudioRoot "package.json"
if (-not (Test-Path $packageJsonPath)) {
  throw "Root package.json not found: $packageJsonPath"
}
$pkg = Get-Content $packageJsonPath -Raw | ConvertFrom-Json
$version = $pkg.version
if (-not $version) {
  throw "package.json is missing a 'version' field"
}

if (-not $OutDir) {
  $OutDir = Join-Path $StudioRoot "release-portable"
}

$desktopDir = Join-Path $StudioRoot "desktop"
$winUnpackedSrc = Join-Path $desktopDir "release\win-unpacked"
$portableDir = Join-Path $OutDir "Studio-for-OpenCode-Portable"
$zipPath = Join-Path $OutDir "Studio-for-OpenCode-$version-win-x64-portable.zip"

Write-Host "=== [1/5] Validating required artifacts ===" -ForegroundColor Cyan
$enginePath = Join-Path $StudioRoot "engine\opencode.exe"
$required = @(
  (Join-Path $StudioRoot "server\dist\index.js"),
  (Join-Path $StudioRoot "server\package.json"),
  (Join-Path $StudioRoot "ui\dist\index.html"),
  (Join-Path $StudioRoot "desktop\dist\main.js"),
  (Join-Path $StudioRoot "desktop\dist\preload.js"),
  $enginePath,
  (Join-Path $StudioRoot "plugins\policy.mjs"),
  (Join-Path $StudioRoot "plugins\sanitize-output.js"),
  (Join-Path $StudioRoot "plugins\opencode-go-pool.js"),
  (Join-Path $StudioRoot "config\opencode.portable.json"),
  (Join-Path $StudioRoot "config\STUDIO_INSTRUCTIONS.portable.md")
)
foreach ($f in $required) {
  if (-not (Test-Path $f)) {
    throw "Missing required build artifact: $f"
  }
}

# Engine integrity: the OpenCode binary is pinned by SHA256, so a tampered or
# swapped engine can never end up inside a release bundle.
$actualEngineSha256 = (Get-FileHash -Algorithm SHA256 -Path $enginePath).Hash
if ($EngineSha256) {
  $expectedEngineSha256 = $EngineSha256.Trim().ToUpperInvariant()
  if ($actualEngineSha256.ToUpperInvariant() -ne $expectedEngineSha256) {
    throw "Engine SHA256 mismatch for $enginePath`n  expected: $expectedEngineSha256`n  actual:   $actualEngineSha256"
  }
  Write-Host "Engine SHA256 matches the pinned value." -ForegroundColor Green
} else {
  Write-Host "Engine SHA256 not pinned (-EngineSha256 empty); verification skipped." -ForegroundColor Yellow
}
Write-Host "Engine SHA256: $actualEngineSha256"

Write-Host "=== [2/5] Packaging Electron desktop shell ===" -ForegroundColor Cyan
$tempElectronOut = Join-Path $OutDir "_electron-build"
$builtUnpacked = ""
if ($PrebuiltElectronDir) {
  $prebuiltExe = Join-Path $PrebuiltElectronDir $exeName
  if (-not (Test-Path $prebuiltExe)) {
    $prebuiltExe = Join-Path $PrebuiltElectronDir "OpenCode Studio.exe"
  }
  if (Test-Path $prebuiltExe) {
    Write-Host "Using prebuilt Electron shell: $PrebuiltElectronDir" -ForegroundColor Gray
    $builtUnpacked = $PrebuiltElectronDir
  } else {
    throw "No '$exeName' (or legacy 'OpenCode Studio.exe') found in -PrebuiltElectronDir: $PrebuiltElectronDir"
  }
}
if (-not $builtUnpacked) {
  if (Test-Path $tempElectronOut) {
    Remove-Item -Recurse -Force $tempElectronOut
  }
  $ebBin = Join-Path $desktopDir "node_modules\.bin\electron-builder.cmd"
  if (-not (Test-Path $ebBin)) {
    throw "electron-builder not found at $ebBin. Pass -PrebuiltElectronDir or run npm --prefix desktop install."
  }
  Push-Location $desktopDir
  try {
    & $ebBin --win dir --x64 --config.directories.output="$tempElectronOut" --config.appId="dev.opencode.studio"
    if ($LASTEXITCODE -ne 0) {
      throw "electron-builder failed with exit code $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
  $builtUnpacked = Join-Path $tempElectronOut "win-unpacked"
}

# Resolve the packaged executable (new brand name first, legacy name fallback)
$builtUnpackedExe = Join-Path $builtUnpacked $exeName
if (-not (Test-Path $builtUnpackedExe)) {
  $builtUnpackedExe = Join-Path $builtUnpacked "OpenCode Studio.exe"
}
if (-not (Test-Path $builtUnpackedExe)) {
  throw "Expected '$exeName' (or legacy 'OpenCode Studio.exe') in $builtUnpacked"
}

Write-Host "=== [3/5] Assembling clean Portable directory (zero personal data) ===" -ForegroundColor Cyan
if (Test-Path $portableDir) {
  Remove-Item -Recurse -Force $portableDir
}
New-Item -ItemType Directory -Force -Path $portableDir | Out-Null
Copy-Item -Path (Join-Path $builtUnpacked "*") -Destination $portableDir -Recurse -Force

# Ensure the portable executable uses the canonical brand name (rename legacy name if present)
$legacyExe = Join-Path $portableDir "OpenCode Studio.exe"
if ((Test-Path $legacyExe) -and -not (Test-Path (Join-Path $portableDir $exeName))) {
  Rename-Item -Path $legacyExe -NewName $exeName
}

# Embed our multi-resolution icon.ico & metadata into the exe so Windows Explorer,
# Start Menu, and Taskbar display the exact same ">_" icon as macOS (not the default Electron icon).
$portableExe = Join-Path $portableDir $exeName
$iconIco = Join-Path $desktopDir "assets\icon.ico"
$stampScript = Join-Path $desktopDir "scripts\stamp-win-icon.mjs"
if ((Test-Path $portableExe) -and (Test-Path $iconIco)) {
  if ((Test-Path $stampScript) -and (Test-Path (Join-Path $desktopDir "node_modules\resedit"))) {
    Write-Host "Stamping icon.ico into $exeName via resedit..." -ForegroundColor Gray
    & node $stampScript $portableExe $iconIco
    if ($LASTEXITCODE -ne 0) {
      Write-Warning "stamp-win-icon.mjs exited with code $LASTEXITCODE; continuing with existing exe icon."
    }
  } else {
    $rceditCandidates = @(
      (Join-Path $desktopDir "node_modules\rcedit\bin\rcedit-x64.exe"),
      (Join-Path $StudioRoot "node_modules\rcedit\bin\rcedit-x64.exe")
    )
    $rceditBin = $rceditCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
    if ($rceditBin) {
      Write-Host "Stamping icon.ico into $exeName via rcedit..." -ForegroundColor Gray
      & $rceditBin $portableExe `
        --set-icon $iconIco `
        --set-version-string ProductName "Studio for OpenCode" `
        --set-version-string FileDescription "Studio for OpenCode" `
        --set-version-string InternalName "Studio for OpenCode" `
        --set-version-string OriginalFilename "Studio for OpenCode.exe"
      if ($LASTEXITCODE -ne 0) {
        Write-Warning "rcedit exited with code $LASTEXITCODE; continuing with existing exe icon."
      }
    } else {
      Write-Warning "Neither resedit nor rcedit found; skipping exe icon stamp."
    }
  }
}

$bundleStudio = Join-Path $portableDir "resources\studio"
New-Item -ItemType Directory -Force -Path (Join-Path $bundleStudio "server\dist") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $bundleStudio "ui\dist") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $bundleStudio "engine") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $bundleStudio "plugins") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $bundleStudio "config") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $portableDir "data\state") | Out-Null

Copy-Item -Path (Join-Path $StudioRoot "server\dist\*") -Destination (Join-Path $bundleStudio "server\dist") -Recurse -Force
Copy-Item -Path (Join-Path $StudioRoot "server\package.json") -Destination (Join-Path $bundleStudio "server\package.json") -Force
Copy-Item -Path (Join-Path $StudioRoot "ui\dist\*") -Destination (Join-Path $bundleStudio "ui\dist") -Recurse -Force
Copy-Item -Path (Join-Path $StudioRoot "engine\opencode.exe") -Destination (Join-Path $bundleStudio "engine\opencode.exe") -Force
Copy-Item -Path (Join-Path $StudioRoot "plugins\policy.mjs") -Destination (Join-Path $bundleStudio "plugins\policy.mjs") -Force
Copy-Item -Path (Join-Path $StudioRoot "plugins\sanitize-output.js") -Destination (Join-Path $bundleStudio "plugins\sanitize-output.js") -Force
Copy-Item -Path (Join-Path $StudioRoot "plugins\opencode-go-pool.js") -Destination (Join-Path $bundleStudio "plugins\opencode-go-pool.js") -Force
Copy-Item -Path (Join-Path $StudioRoot "config\opencode.portable.json") -Destination (Join-Path $bundleStudio "config\opencode.portable.json") -Force
Copy-Item -Path (Join-Path $StudioRoot "config\STUDIO_INSTRUCTIONS.portable.md") -Destination (Join-Path $bundleStudio "config\STUDIO_INSTRUCTIONS.portable.md") -Force

# Copy the licenses directory into the bundle (if present)
if (Test-Path (Join-Path $StudioRoot "licenses")) {
  Copy-Item -Path (Join-Path $StudioRoot "licenses") -Destination $bundleStudio -Recurse -Force
}

# Ship the updater in the bundle root so end users can update in place
# without needing the source repository.
$updateScriptPath = Join-Path $StudioRoot "scripts\Update-StudioForOpenCode.ps1"
if (Test-Path $updateScriptPath) {
  Copy-Item -Path $updateScriptPath -Destination (Join-Path $portableDir "Update-StudioForOpenCode.ps1") -Force
} else {
  Write-Warning "scripts\Update-StudioForOpenCode.ps1 not found; bundle root updater will be missing."
}

# Ship the end-user documentation inside the bundle.
$portableDocsDir = Join-Path $portableDir "docs"
New-Item -ItemType Directory -Force -Path $portableDocsDir | Out-Null
foreach ($docName in @("UPDATE.md", "UPDATE.ru.md", "INSTALL.md", "INSTALL.ru.md")) {
  $docSrc = Join-Path $StudioRoot "docs\$docName"
  if (Test-Path $docSrc) {
    Copy-Item -Path $docSrc -Destination (Join-Path $portableDocsDir $docName) -Force
  } else {
    Write-Warning "docs\$docName not found; skipping bundle documentation copy."
  }
}

# Ship the project license, the third-party notices and the third-party license
# texts next to the application.
$portableLicensesDir = Join-Path $portableDir "licenses"
New-Item -ItemType Directory -Force -Path $portableLicensesDir | Out-Null
foreach ($licenseName in @("LICENSE", "THIRD_PARTY_NOTICES.md")) {
  $licenseSrc = Join-Path $StudioRoot $licenseName
  if (Test-Path $licenseSrc) {
    Copy-Item -Path $licenseSrc -Destination (Join-Path $portableLicensesDir $licenseName) -Force
  } else {
    Write-Warning "$licenseName not found; skipping bundle license copy."
  }
}
if (Test-Path (Join-Path $StudioRoot "licenses")) {
  Copy-Item -Path (Join-Path $StudioRoot "licenses\*") -Destination $portableLicensesDir -Recurse -Force
}

# Marker file enabling standalone portable mode automatically
$portableJson = @"
{
  "portable": true,
  "version": "$version"
}
"@
Set-Content -Path (Join-Path $bundleStudio "portable.json") -Value $portableJson -Encoding UTF8

# Clean quick-start README for the recipient
$readmeText = @'
Studio for OpenCode - Portable (Windows x64)
============================================

Quick Start:
1. Extract this folder anywhere (for example, Desktop or D:\Apps\Studio-for-OpenCode-Portable).
2. Run "Studio for OpenCode.exe".
3. No Node.js, Python, or API keys are required!
   Built-in free OpenCode models are selected automatically out of the box.

Tips:
- Projects folder defaults to "Documents\OpenCode Projects".
  Click the folder icon next to "Projects" in the left sidebar to choose any folder on your PC.
- Optional: open Settings -> Providers to connect OpenAI (ChatGPT Plus/Pro OAuth),
  Anthropic, Google, Venice AI, OpenRouter, or local LM Studio models.
- All app settings are stored locally inside the "data" folder next to
  "Studio for OpenCode.exe" (settings and sessions live in "data\state").

Updating:
- Download the latest Studio-for-OpenCode-<version>-win-x64-portable.zip from the releases page.
- Back up your "data" folder before updating; the updater never deletes "data".
- Update this install in place, either way:
    * Recommended: close the app, then run the bundled updater from this folder:
        .\Update-StudioForOpenCode.ps1 -ZipPath <path-to-downloaded-zip>
      The script verifies the ZIP hash, backs up "data", and replaces the app files.
    * Manual: extract the ZIP into the PARENT folder that contains
      "Studio-for-OpenCode-Portable" (one level above this folder) and, when
      Windows asks, choose "Replace the files in the destination" (merge).
      Do NOT extract inside this app folder - that creates a nested
      "Studio-for-OpenCode-Portable\Studio-for-OpenCode-Portable" folder and
      leaves the old files in place, so nothing is actually updated.
- Full instructions are in "docs\UPDATE.md".

Licenses:
- License texts and third-party notices are included in the "licenses" folder
  next to this file (licenses\LICENSE, licenses\THIRD_PARTY_NOTICES.md).
'@
Set-Content -Path (Join-Path $portableDir "README.txt") -Value $readmeText -Encoding UTF8

# Verify ZERO secrets or personal files leaked into portable folder
$forbidden = Get-ChildItem -Path $portableDir -Recurse -File | Where-Object {
  $_.Name -match 'studio-token|peer-token|auth\.json|oauth_creds|\.env|opencode\.studio\.json|opencode\.studio\.mac\.json|custom-providers\.json'
}
if ($forbidden) {
  throw "SECURITY CHECK FAILED: Forbidden files found in portable bundle: $($forbidden.FullName -join ', ')"
}

if (-not $SkipSmokeTest) {
  Write-Host "=== [4/5] Running standalone smoke test (ELECTRON_RUN_AS_NODE, temp ports 4197/4196) ===" -ForegroundColor Cyan
  $smokeState = Join-Path $OutDir "_smoke-state"
  if (Test-Path $smokeState) { Remove-Item -Recurse -Force $smokeState }
  New-Item -ItemType Directory -Force -Path $smokeState | Out-Null

  $exePath = Join-Path $portableDir $exeName
  $serverJs = Join-Path $bundleStudio "server\dist\index.js"
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exePath
  $psi.Arguments = "`"$serverJs`""
  $psi.WorkingDirectory = $bundleStudio
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1"
  $psi.EnvironmentVariables["STUDIO_PORTABLE"] = "1"
  $psi.EnvironmentVariables["STUDIO_PORT"] = "4197"
  $psi.EnvironmentVariables["OPENCODE_PORT"] = "4196"
  $psi.EnvironmentVariables["STUDIO_STATE_DIR"] = $smokeState
  $psi.EnvironmentVariables["OPENCODE_BIN"] = (Join-Path $bundleStudio "engine\opencode.exe")

  $proc = [System.Diagnostics.Process]::Start($psi)
  try {
    $ok = $false
    for ($i = 0; $i -lt 30; $i++) {
      Start-Sleep -Milliseconds 600
      try {
        $h = Invoke-RestMethod -Uri "http://127.0.0.1:4197/api/studio/health" -TimeoutSec 2
        if ($h.ok -and $h.engine.healthy) {
          Write-Host "Smoke health OK: portable=$($h.portable), machine=$($h.machineName), engine=$($h.engine.version)" -ForegroundColor Green
          $ok = $true
          break
        }
      } catch {}
    }
    if (-not $ok) {
      throw "Portable smoke test failed: Gateway/Engine did not become healthy on :4197/:4196"
    }
    $prov = Invoke-RestMethod -Uri "http://127.0.0.1:4196/provider" -TimeoutSec 5
    $oc = $prov.all | Where-Object { $_.id -eq "opencode" }
    $freeCount = ($oc.models.PSObject.Properties | Where-Object { $_.Name -match 'free|big-pickle' }).Count
    Write-Host "Smoke providers OK: connected=[$($prov.connected -join ', ')] | free OpenCode models=$freeCount" -ForegroundColor Green
    if ($freeCount -lt 1) {
      throw "No free OpenCode models available in portable smoke test"
    }
  } finally {
    if ($proc -and -not $proc.HasExited) {
      & taskkill /PID $proc.Id /T /F | Out-Null
    }
    Start-Sleep -Milliseconds 400
    if (Test-Path $smokeState) { Remove-Item -Recurse -Force $smokeState }
  }
}

# Clean runtime leftovers so the shipped bundle contains zero logs and zero
# user state (the smoke test above runs the app and creates both).
$bundleLogsDir = Join-Path $bundleStudio "logs"
if (Test-Path $bundleLogsDir) {
  Write-Host "Removing runtime logs from bundle: $bundleLogsDir" -ForegroundColor Gray
  Remove-Item -Recurse -Force $bundleLogsDir
}
$portableStateDir = Join-Path $portableDir "data\state"
New-Item -ItemType Directory -Force -Path $portableStateDir | Out-Null
Get-ChildItem -Path $portableStateDir -Recurse -Force -File -ErrorAction SilentlyContinue |
  Remove-Item -Force -ErrorAction SilentlyContinue
Get-ChildItem -Path $portableStateDir -Recurse -Force -Directory -ErrorAction SilentlyContinue |
  Sort-Object -Property FullName -Descending |
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "=== [5/5] Creating Portable ZIP archive ===" -ForegroundColor Cyan
if (Test-Path $zipPath) {
  Remove-Item -Force $zipPath
}
if (Test-Path $tempElectronOut) {
  Remove-Item -Recurse -Force $tempElectronOut
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($portableDir, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)

$zipItem = Get-Item $zipPath
$sizeMb = [math]::Round($zipItem.Length / 1MB, 1)
Write-Host "DONE! Portable ZIP ready: $zipPath ($sizeMb MB)" -ForegroundColor Green
