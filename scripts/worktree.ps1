param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('create', 'remove')]
  [string]$Action,

  [Parameter(Mandatory = $true)]
  [string]$RepoRoot,

  [Parameter(Mandatory = $true)]
  [string]$WorktreePath,

  [string]$Ref = 'HEAD',
  [string]$Branch,
  [switch]$Detach,
  [string]$PrivatePluginsDir
)

$ErrorActionPreference = 'Stop'

if ($Action -eq 'create') {
  if ($Detach -and $Branch) {
    throw 'Specify either -Detach or -Branch, not both.'
  }

  $gitArgs = @('-C', $RepoRoot, 'worktree', 'add')
  if ($Detach) {
    $gitArgs += @('--detach', $WorktreePath, $Ref)
  } elseif ($Branch) {
    $gitArgs += @('-b', $Branch, $WorktreePath, $Ref)
  } else {
    $gitArgs += @($WorktreePath, $Ref)
  }

  & git @gitArgs
  if ($LASTEXITCODE -ne 0) {
    throw "git worktree add failed with exit code $LASTEXITCODE"
  }

  $repoNodeModules = Join-Path $RepoRoot 'node_modules'
  $wtNodeModules = Join-Path $WorktreePath 'node_modules'
  if ((Test-Path -LiteralPath $repoNodeModules) -and -not (Test-Path -LiteralPath $wtNodeModules)) {
    & cmd /c mklink /J $wtNodeModules $repoNodeModules
    if ($LASTEXITCODE -ne 0) {
      throw "Failed to create node_modules junction (exit code $LASTEXITCODE)"
    }
  }

  if ($PrivatePluginsDir) {
    if (-not (Test-Path -LiteralPath $PrivatePluginsDir)) {
      throw "PrivatePluginsDir not found: $PrivatePluginsDir"
    }
    $destPlugins = Join-Path $WorktreePath 'private-plugins'
    # Real copy avoids cross-drive junction failures in renderer Vitest runs.
    & robocopy $PrivatePluginsDir $destPlugins /E /XD .git /NFL /NDL /NJH /NJS | Out-Null
    if ($LASTEXITCODE -ge 8) {
      throw "robocopy private-plugins failed with exit code $LASTEXITCODE"
    }
    Write-Output "Copied private-plugins to $destPlugins"
  }

  Write-Output "Worktree ready: $WorktreePath"
  exit 0
}

# Action: remove
if (Test-Path -LiteralPath $WorktreePath) {
  $wtNodeModules = Join-Path $WorktreePath 'node_modules'
  if (Test-Path -LiteralPath $wtNodeModules) {
    $item = Get-Item -LiteralPath $wtNodeModules -Force
    if (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      Write-Error "ABORT: $wtNodeModules is NOT a ReparsePoint junction. Refusing to delete."
      exit 2
    }
    $item.Delete()
    if (Test-Path -LiteralPath $wtNodeModules) {
      throw "Failed to remove junction: $wtNodeModules"
    }
    $repoNodeModules = Join-Path $RepoRoot 'node_modules'
    if (-not (Test-Path -LiteralPath $repoNodeModules)) {
      throw "Safety check failed: $repoNodeModules is missing after junction removal."
    }
    $repoVitest = Join-Path $repoNodeModules 'vitest'
    if ((Test-Path -LiteralPath $repoVitest) -eq $false -and (Test-Path -LiteralPath (Join-Path $RepoRoot 'package.json'))) {
      Write-Warning "vitest folder not found under $repoNodeModules"
    }
  }

  # Clear nested MAX_PATH artifacts (such as unpacked node-pty) before removing directory.
  $emptyDir = Join-Path ([IO.Path]::GetTempPath()) ('agy-empty-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $emptyDir | Out-Null
  try {
    & robocopy $emptyDir $WorktreePath /MIR /NFL /NDL /NJH /NJS | Out-Null
    if ($LASTEXITCODE -ge 8) {
      throw "robocopy cleanup failed with exit code $LASTEXITCODE"
    }
  } finally {
    Remove-Item -LiteralPath $emptyDir -Force -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath $WorktreePath -Force -Recurse
}

& git -C $RepoRoot worktree prune
if ($LASTEXITCODE -ne 0) {
  throw "git worktree prune failed with exit code $LASTEXITCODE"
}

Write-Output "Worktree removed: $WorktreePath"
exit 0
