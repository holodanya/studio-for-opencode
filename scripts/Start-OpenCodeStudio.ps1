param(
  [switch]$NoBrowser,
  [int]$Port = 4097,
  [int]$EnginePort = 4096
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stateDir = Join-Path $root 'state'
$logsDir = Join-Path $root 'logs'
New-Item -ItemType Directory -Force -Path $stateDir, $logsDir | Out-Null

$pidFile = Join-Path $stateDir 'studio.pid'
$serverEntry = Join-Path $root 'server\dist\index.js'
$uiIndex = Join-Path $root 'ui\dist\index.html'

if (-not (Test-Path $serverEntry)) {
  throw "Server build missing ($serverEntry). Run 'npm run build' in $root first."
}
if (-not (Test-Path $uiIndex)) {
  throw "UI build missing ($uiIndex). Run 'npm run build:ui' in $root first."
}

$healthUrl = "http://127.0.0.1:$Port/api/studio/health"
$alreadyUp = $false
try {
  $resp = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
  if ($resp.ok) { $alreadyUp = $true }
} catch {}

if (-not $alreadyUp) {
  $env:STUDIO_PORT = "$Port"
  $env:OPENCODE_PORT = "$EnginePort"
  $studioConfig = Join-Path $root 'config\opencode.studio.json'
  $configCmdPart = ""
  if (Test-Path $studioConfig) {
    $env:OPENCODE_CONFIG = $studioConfig
    $configCmdPart = "set OPENCODE_CONFIG=$studioConfig&& "
  }

  $outLog = Join-Path $logsDir 'studio-stdout.log'
  $errLog = Join-Path $logsDir 'studio-stderr.log'

  # Launch completely detached via WMI/CIM Win32_Process so no stdout/stderr
  # handles are inherited by caller shells or background launchers.
  $cmdLine = "cmd.exe /c `"set STUDIO_PORT=$Port&& set OPENCODE_PORT=$EnginePort&& ${configCmdPart}node.exe `"$serverEntry`" 1>`"$outLog`" 2>`"$errLog`"`""
  # ShowWindow=0: without it the console (Windows Terminal) window stays open next to Studio.
  $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
  $created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine = $cmdLine
    CurrentDirectory = $root
    ProcessStartupInformation = $startup
  }
  if ($created.ReturnValue -ne 0) {
    throw "Failed to spawn detached Studio for OpenCode process (WMI code $($created.ReturnValue))"
  }

  Start-Sleep -Milliseconds 400
  $nodeProc = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq 'node.exe' -and $_.CommandLine -like '*server*dist*index.js*'
  } | Select-Object -First 1
  $studioPid = if ($nodeProc) { $nodeProc.ProcessId } else { $created.ProcessId }
  Set-Content -Path $pidFile -Value $studioPid -Encoding ascii

  $ready = $false
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    try {
      $resp = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
      if ($resp.ok -and $resp.engine.healthy) {
        $ready = $true
        break
      }
    } catch {}
  }

  if (-not $ready) {
    Write-Warning "Studio for OpenCode started (PID $studioPid) but engine health check is still warming up. Check $outLog and $errLog."
  } else {
    Write-Output "Studio for OpenCode ready at http://127.0.0.1:$Port (PID $studioPid)"
    if ($resp.tailscaleUrl) {
      Write-Output "Tailscale URL: $($resp.tailscaleUrl)"
    }
  }
} else {
  Write-Output "Studio for OpenCode already running at http://127.0.0.1:$Port"
}

if (-not $NoBrowser) {
  $appUrl = "http://127.0.0.1:$Port"
  $edge = @(
    "$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1

  if ($edge) {
    Start-Process -FilePath $edge -ArgumentList @("--app=$appUrl", "--window-size=1480,940")
  } else {
    Start-Process $appUrl
  }
}
