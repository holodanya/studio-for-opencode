#Requires -Version 5.1
<#
.SYNOPSIS
  Safely update an existing portable "Studio for OpenCode" installation from a new
  release ZIP, preserving the user's local "data" folder (never deleted).

.DESCRIPTION
  Run this script from the bundle root - the folder that contains
  "Studio for OpenCode.exe" and "Update-StudioForOpenCode.ps1" - or pass
  -InstallDir pointing at that folder.

  If -InstallDir points at the PARENT folder (the one that holds
  Studio-for-OpenCode-Portable\), the script auto-detects the single
  immediate subfolder that contains the exe and uses it. If no subfolder (or
  more than one) contains the exe, the script stops with an error instead of
  writing files into the wrong place.

.PARAMETER ZipPath
  Path to the downloaded release ZIP.

.PARAMETER InstallDir
  Folder that contains "Studio for OpenCode.exe" - the Studio-for-OpenCode-Portable
  folder, not its parent. Defaults to the parent of the scripts\ folder.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)]
  [string]$ZipPath,
  [string]$InstallDir = "",
  [bool]$Backup = $true,
  [switch]$Force
)

$ErrorActionPreference = "Stop"

$exeName = "Studio for OpenCode.exe"

if (-not $InstallDir) {
  # Default: the folder containing this script's scripts/ folder (the install root)
  $InstallDir = Split-Path -Parent $PSScriptRoot
}
if (-not (Test-Path $InstallDir)) {
  throw "Install directory not found: $InstallDir"
}
$InstallDir = (Resolve-Path $InstallDir).Path

# InstallDir sanity check: it must be the folder that actually contains the app
# executable. Users often point at the PARENT folder (the one that holds
# Studio-for-OpenCode-Portable\). In that case we descend into the single
# immediate subfolder that contains the exe instead of failing.
$exeInInstallDir = Join-Path $InstallDir $exeName
if (-not (Test-Path $exeInInstallDir)) {
  $exeSubfolders = @(Get-ChildItem -Path $InstallDir -Directory -ErrorAction SilentlyContinue |
    Where-Object { Test-Path (Join-Path $_.FullName $exeName) })
  if ($exeSubfolders.Count -eq 1) {
    $detectedInstallDir = $exeSubfolders[0].FullName
    Write-Host "InstallDir '$InstallDir' does not contain '$exeName'." -ForegroundColor Yellow
    Write-Host "Selected app folder: $detectedInstallDir" -ForegroundColor Green
    $InstallDir = $detectedInstallDir
  } else {
    $detail = if ($exeSubfolders.Count -eq 0) {
      "No immediate subfolder of '$InstallDir' contains '$exeName'."
    } else {
      "Multiple subfolders of '$InstallDir' contain '$exeName': " +
        (($exeSubfolders | ForEach-Object { $_.FullName }) -join ", ")
    }
    throw ("InstallDir must be the folder containing 'Studio for OpenCode.exe' (the Studio-for-OpenCode-Portable folder, not its parent). " +
      "Run this script from the bundle root (the folder that contains 'Studio for OpenCode.exe' and 'Update-StudioForOpenCode.ps1'), " +
      "or pass -InstallDir pointing at that folder. Current -InstallDir: '$InstallDir'. $detail")
  }
}

if (-not (Test-Path $ZipPath)) {
  throw "Update ZIP not found: $ZipPath"
}
$ZipPath = (Resolve-Path $ZipPath).Path

Write-Host "=== [1/6] Validating update package ===" -ForegroundColor Cyan

# Optional sidecar .sha256 file (same path as the zip + .sha256)
$shaFile = "$ZipPath.sha256"
if (Test-Path $shaFile) {
  Write-Host "Found sidecar checksum: $shaFile"
  $expected = ((Get-Content $shaFile -Raw).Trim() -split '\s+')[0]
  $actual = (Get-FileHash -Algorithm SHA256 -Path $ZipPath).Hash
  if ($actual -ne $expected) {
    throw "SHA256 mismatch for $ZipPath`n  expected: $expected`n  actual:   $actual"
  }
  Write-Host "SHA256 verification passed." -ForegroundColor Green
}

Write-Host "=== [2/6] Detecting running Studio for OpenCode processes ===" -ForegroundColor Cyan
$running = Get-CimInstance Win32_Process -Filter "Name = '$exeName'" -ErrorAction SilentlyContinue | Where-Object {
  $_.ExecutablePath -and $_.ExecutablePath.StartsWith($InstallDir, [System.StringComparison]::OrdinalIgnoreCase)
}
if ($running) {
  if ($Force) {
    Write-Warning "Running instance(s) detected under $InstallDir but -Force was specified; continuing (locked files may fail to overwrite)."
  } else {
    throw "Studio for OpenCode is currently running under $InstallDir. Close it first, or pass -Force to proceed."
  }
}

Write-Host "=== [3/6] Backing up data folder ===" -ForegroundColor Cyan
$dataDir = Join-Path $InstallDir "data"
$hadDataBefore = Test-Path $dataDir
$hadStateBefore = Test-Path (Join-Path $dataDir "state")
$dataStateBefore = 0
if ($hadStateBefore) {
  $dataStateBefore = (Get-ChildItem (Join-Path $dataDir "state") -Recurse -File -ErrorAction SilentlyContinue | Measure-Object).Count
}
if ($Backup) {
  if ($hadDataBefore) {
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $backupDir = Join-Path $InstallDir "data.backup-$stamp"
    $n = 1
    while (Test-Path $backupDir) {
      $backupDir = Join-Path $InstallDir ("data.backup-$stamp-" + $n)
      $n++
    }
    Copy-Item -Path $dataDir -Destination $backupDir -Recurse -Force
    Write-Host "Backed up $dataDir -> $backupDir"
  } else {
    Write-Host "No existing data folder; nothing to back up."
  }
} else {
  Write-Host "-Backup is false; skipping data backup."
}

Write-Host "=== [4/6] Extracting update package ===" -ForegroundColor Cyan
$tmpRoot = Join-Path $env:TEMP ("studio-update-" + [guid]::NewGuid().ToString("N"))
$extractDir = Join-Path $tmpRoot "new"
New-Item -ItemType Directory -Force -Path $extractDir | Out-Null
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::ExtractToDirectory($ZipPath, $extractDir)

  # If the ZIP wrapped everything in a single top-level folder, descend into it
  $sourceDir = $extractDir
  $topDirs = @(Get-ChildItem $extractDir -Directory -ErrorAction SilentlyContinue)
  $topFiles = @(Get-ChildItem $extractDir -File -ErrorAction SilentlyContinue)
  if ($topDirs.Count -eq 1 -and $topFiles.Count -eq 0) {
    $sourceDir = $topDirs[0].FullName
  }

  Write-Host "=== [5/6] Copying new files (excluding data) ===" -ForegroundColor Cyan
  robocopy $sourceDir $InstallDir /E /XD data /NFL /NDL /NJH /NJS /NP /R:2 /W:2 | Out-Null
  $rc = $LASTEXITCODE
  if ($rc -ge 8) {
    throw "robocopy failed with exit code $rc"
  }
} finally {
  if (Test-Path $tmpRoot) { Remove-Item -Recurse -Force $tmpRoot }
}

Write-Host "=== [6/6] Verifying settings preserved ===" -ForegroundColor Cyan
$dataExistsAfter = Test-Path $dataDir
$stateExistsAfter = Test-Path (Join-Path $dataDir "state")
if ($hadStateBefore -and -not $stateExistsAfter) {
  throw "SETTINGS PRESERVATION FAILED: data\state existed before the update but is now missing."
}
if ($hadDataBefore -and -not $dataExistsAfter) {
  throw "SETTINGS PRESERVATION FAILED: data folder existed before the update but is now missing."
}
$dataStateAfter = 0
if ($stateExistsAfter) {
  $dataStateAfter = (Get-ChildItem (Join-Path $dataDir "state") -Recurse -File -ErrorAction SilentlyContinue | Measure-Object).Count
}
if ($hadStateBefore -and ($dataStateAfter -lt $dataStateBefore)) {
  Write-Warning "Settings file count decreased: before=$dataStateBefore after=$dataStateAfter"
}
Write-Host "settings preserved: data\state exists=$stateExistsAfter; files before=$dataStateBefore after=$dataStateAfter" -ForegroundColor Green
Write-Host "Update complete: $InstallDir" -ForegroundColor Green
