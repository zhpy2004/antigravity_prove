param(
  [Parameter(Mandatory = $true)]
  [string]$SetupPath,

  [string]$LogPath = (Join-Path ([IO.Path]::GetTempPath()) 'antigravity-desktop-install.log'),
  [string]$ExpectedAsarHash,
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\antigravity-desktop'),
  [string]$ProcessName = 'antigravity-desktop',
  [string]$ExecutableName = 'antigravity-desktop.exe',
  [int]$DelaySeconds = 10,
  [switch]$LaunchDetached
)

function Write-Log([string]$msg) {
  $parent = Split-Path -Parent $LogPath
  if ($parent -and -not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
  }
  $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  Add-Content -LiteralPath $LogPath -Encoding UTF8 -Value "[$ts] $msg"
}

if ($LaunchDetached) {
  $ErrorActionPreference = 'Stop'
  if (-not (Test-Path -LiteralPath $SetupPath)) {
    Write-Error "Setup executable not found: $SetupPath"
    exit 2
  }

  $beforeCount = if (Test-Path -LiteralPath $LogPath) {
    @(Get-Content -LiteralPath $LogPath -Encoding UTF8).Count
  } else {
    0
  }

  $argList = @(
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-WindowStyle', 'Hidden',
    '-File', ('"' + $PSCommandPath + '"'),
    '-SetupPath', ('"' + $SetupPath + '"'),
    '-LogPath', ('"' + $LogPath + '"'),
    '-InstallDir', ('"' + $InstallDir + '"'),
    '-ProcessName', ('"' + $ProcessName + '"'),
    '-ExecutableName', ('"' + $ExecutableName + '"'),
    '-DelaySeconds', $DelaySeconds
  )
  if ($ExpectedAsarHash) {
    $argList += @('-ExpectedAsarHash', ('"' + $ExpectedAsarHash + '"'))
  }
  $cmd = 'powershell.exe ' + ($argList -join ' ')

  # Win32_Process.Create spawns outside the caller's Windows Job Object.
  $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }
  if ($res.ReturnValue -ne 0) {
    Write-Error "Win32_Process.Create failed with ReturnValue=$($res.ReturnValue)"
    exit $res.ReturnValue
  }

  $deadline = (Get-Date).AddSeconds(4)
  $newLines = @()
  while ((Get-Date) -lt $deadline) {
    if (Test-Path -LiteralPath $LogPath) {
      $all = @(Get-Content -LiteralPath $LogPath -Encoding UTF8)
      if ($all.Count -gt $beforeCount) {
        $newLines = $all[$beforeCount..($all.Count - 1)]
        break
      }
    }
    Start-Sleep -Milliseconds 250
  }

  $alive = (Get-Process -Id $res.ProcessId -ErrorAction SilentlyContinue) -ne $null
  Write-Output "PID=$($res.ProcessId) alive=$alive appended=$($newLines.Count)"
  $newLines | ForEach-Object { Write-Output $_ }
  if ($newLines.Count -eq 0 -or -not $alive) {
    Write-Error 'Detached updater failed to start cleanly.'
    exit 3
  }
  exit 0
}

$ErrorActionPreference = 'Continue'
Write-Log "Detached updater started; sleeping $DelaySeconds seconds before closing $ProcessName."
Start-Sleep -Seconds $DelaySeconds

$procs = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue
if ($procs) {
  Write-Log ("Stopping $($procs.Count) $ProcessName process(es)...")
  $procs | Stop-Process -Force -ErrorAction SilentlyContinue
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    if (-not (Get-Process -Name $ProcessName -ErrorAction SilentlyContinue)) { break }
  }
}

$remaining = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue
if ($remaining) {
  Write-Log "ERROR: $ProcessName still running after 15s (PIDs: $($remaining.Id -join ',')). Aborting."
  exit 1
}
Write-Log "All $ProcessName processes exited cleanly."

if (-not (Test-Path -LiteralPath $SetupPath)) {
  Write-Log "ERROR: Setup executable not found: $SetupPath"
  exit 2
}

Write-Log "Running silent installer: $SetupPath /S"
$proc = Start-Process -FilePath $SetupPath -ArgumentList '/S' -Wait -PassThru
Write-Log "Installer exit code: $($proc.ExitCode)"
if ($proc.ExitCode -ne 0) {
  Write-Log 'ERROR: Silent installer failed; skipping relaunch.'
  exit $proc.ExitCode
}

$installedAsar = Join-Path $InstallDir 'resources\app.asar'
if (Test-Path -LiteralPath $installedAsar) {
  $actualHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $installedAsar).Hash.ToLowerInvariant()
  if ($ExpectedAsarHash) {
    $match = ($actualHash -eq $ExpectedAsarHash.ToLowerInvariant())
    Write-Log "Installed app.asar SHA-256: $actualHash (expected match: $match)"
  } else {
    Write-Log "Installed app.asar SHA-256: $actualHash"
  }
} else {
  Write-Log "ERROR: Installed app.asar not found at $installedAsar"
}

$installedMcp = Join-Path $InstallDir 'resources\app.asar.unpacked\resources\agyhost-mcp.mjs'
Write-Log ("Installed agyhost-mcp.mjs exists: " + (Test-Path -LiteralPath $installedMcp))

$exe = Join-Path $InstallDir $ExecutableName
if (Test-Path -LiteralPath $exe) {
  Write-Log "Relaunching: $exe"
  $launched = Start-Process -FilePath $exe -PassThru
  Write-Log "Relaunched $ProcessName PID: $($launched.Id)"
} else {
  Write-Log "ERROR: Executable not found for relaunch: $exe"
  exit 3
}

Write-Log 'Update and relaunch sequence finished.'
exit 0
