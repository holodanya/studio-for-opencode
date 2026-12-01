#Requires -Version 5.1
<#
.SYNOPSIS
  Downloads and extracts the OpenCode Windows x64 engine (opencode.exe) into the
  engine/ directory. Idempotent: skips the download when a matching engine is already present.
#>
[CmdletBinding()]
param(
  [string]$Version = "v1.19.6",
  [string]$Destination = "",
  [string]$Sha256 = "9A735720499BFAED8FC62DB6F45123AEBFF929F33AF885038068E8068DA51CF5"
)

$ErrorActionPreference = "Stop"

if ($Sha256) {
  Write-Host "Pinned engine SHA256: $Sha256" -ForegroundColor Cyan
} else {
  Write-Host "Engine SHA256 verification disabled (no pinned hash)." -ForegroundColor Yellow
}

if (-not $Destination) {
  $Destination = Join-Path (Split-Path -Parent $PSScriptRoot) "engine"
}

$engineExe = Join-Path $Destination "opencode.exe"
$expectedVersion = $Version.TrimStart('v')
$asset = "opencode-windows-x64.zip"
$url = "https://github.com/anomalyco/opencode/releases/download/$Version/$asset"

# --- Idempotency: skip if a matching engine is already present and runnable ---
if (Test-Path $engineExe) {
  $existing = $null
  try {
    $existing = (& $engineExe --version 2>$null | Out-String).Trim()
  } catch {}
  if ($existing -and ($existing -match [regex]::Escape($expectedVersion))) {
    Write-Host "Engine already present and matches $Version ($existing). Skipping download." -ForegroundColor Green
    $hash = (Get-FileHash -Algorithm SHA256 -Path $engineExe).Hash
    Write-Host "SHA256: $hash"
    if ($Sha256 -and ($hash -ne $Sha256)) {
      throw "SHA256 mismatch for existing $engineExe`n  expected: $Sha256`n  actual:   $hash"
    }
    return
  }
}

New-Item -ItemType Directory -Force -Path $Destination | Out-Null

$tmpDir = Join-Path $env:TEMP ("opencode-engine-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
$zipPath = Join-Path $tmpDir $asset

try {
  Write-Host "Downloading $url ..." -ForegroundColor Cyan
  Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
  try {
    $entry = $zip.Entries | Where-Object { $_.FullName -like "*opencode.exe" } | Select-Object -First 1
    if (-not $entry) {
      throw "opencode.exe not found inside $asset"
    }
    $extractPath = Join-Path $tmpDir "opencode.exe"
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $extractPath, $true)
  } finally {
    $zip.Dispose()
  }

  if (-not (Test-Path $extractPath)) {
    throw "Failed to extract opencode.exe from $asset"
  }
  if (Test-Path $engineExe) {
    Remove-Item -Force $engineExe
  }
  Move-Item -Path $extractPath -Destination $engineExe -Force
} finally {
  if (Test-Path $tmpDir) { Remove-Item -Recurse -Force $tmpDir }
}

if (-not (Test-Path $engineExe)) {
  throw "Engine not found after extraction: $engineExe"
}

$hash = (Get-FileHash -Algorithm SHA256 -Path $engineExe).Hash
Write-Host "Engine installed: $engineExe" -ForegroundColor Green
Write-Host "SHA256: $hash"

if ($Sha256) {
  if ($hash -ne $Sha256) {
    throw "SHA256 mismatch!`n  expected: $Sha256`n  actual:   $hash"
  }
  Write-Host "SHA256 verification passed." -ForegroundColor Green
}

try {
  $v = (& $engineExe --version 2>$null | Out-String).Trim()
  if ($v) { Write-Host "Version: $v" }
} catch {}
