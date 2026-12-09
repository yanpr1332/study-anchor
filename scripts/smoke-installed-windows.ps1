# Only run on the disposable GitHub-hosted Windows job. NSIS may change the
# runner's registry/shortcuts, even when its install directory is temporary.
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'This smoke test only supports disposable GitHub-hosted Windows runners.'
}
$release = Join-Path $PSScriptRoot '..\release'
$setup = @(Get-ChildItem -LiteralPath $release -File -Filter '*.exe')
if ($setup.Count -ne 1) { throw 'Expected one verified NSIS setup executable.' }
$root = Join-Path $env:RUNNER_TEMP ("study-anchor-install-smoke-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $root | Out-Null
$install = Join-Path $root 'Installed App'
$profile = Join-Path $root 'Synthetic Profile'
$diagnostics = Join-Path $profile 'study-anchor-diagnostics.jsonl'
$database = Join-Path $profile 'study-anchor-tasks.sqlite'
$env:STUDY_ANCHOR_USER_DATA_DIR = $profile
Remove-Item Env:ATE_USER_DATA_DIR, Env:ELECTRON_RENDERER_URL -ErrorAction SilentlyContinue

# Keep /D last, without internal quotes, as required by NSIS even with spaces.
$installer = Start-Process -FilePath $setup[0].FullName -ArgumentList "/S /D=$install" -PassThru -WindowStyle Hidden
try {
    if (-not $installer.WaitForExit(90000)) { throw 'NSIS did not finish within 90 seconds.' }
    if ($installer.ExitCode -ne 0) { throw "NSIS exited with code $($installer.ExitCode)." }
} finally {
    if (-not $installer.HasExited) { $installer.Kill() }
    $installer.Dispose()
}

$app = Join-Path $install 'Study Anchor.exe'
if (-not (Test-Path -LiteralPath $app -PathType Leaf)) { throw 'Executable missing from the isolated install directory.' }

function Get-ReadyCount {
    if (-not (Test-Path -LiteralPath $diagnostics -PathType Leaf)) { return 0 }
    try {
        return @(Get-Content -LiteralPath $diagnostics | Where-Object { $_ -match '"code":"APP_READY"' }).Count
    } catch [System.IO.IOException] {
        return 0
    }
}

function Invoke-InstalledApp([int]$ExpectedReadyCount) {
    $proc = Start-Process -FilePath $app -PassThru
    try {
        $deadline = [DateTime]::UtcNow.AddSeconds(75)
        do {
            if ($proc.HasExited) { throw "Installed app exited before readiness: $($proc.ExitCode)." }
            $proc.Refresh()
            $ready = (Get-ReadyCount) -ge $ExpectedReadyCount
            $window = $proc.MainWindowHandle -ne [IntPtr]::Zero
            if (-not ($ready -and $window)) { Start-Sleep -Milliseconds 250 }
        } until (($ready -and $window) -or [DateTime]::UtcNow -ge $deadline)
        if (-not ($ready -and $window)) {
            throw "Installed app did not report both APP_READY and an open window (ready=$ready; window=$window)."
        }
        if (-not $proc.CloseMainWindow() -or -not $proc.WaitForExit(15000) -or $proc.ExitCode -ne 0) {
            throw 'Installed app did not close cleanly.'
        }
    } finally {
        if (-not $proc.HasExited) { $proc.Kill() }
        $proc.Dispose()
    }
}

$fixture = @'
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const [file, mode] = process.argv.slice(2);
const db = new DatabaseSync(file, { readOnly: mode === 'verify' });
try {
  const id = '839c8d62-02b7-46f0-ae3f-8814aea36b1c';
  const title = 'Synthetic installed app restart check';
  if (mode === 'seed') {
    const now = new Date().toISOString();
    db.prepare('INSERT INTO tasks(id, title, priority, created_at, updated_at) VALUES(?,?,?,?,?)')
      .run(id, title, 'normal', now, now);
  } else {
    assert.equal(db.prepare('SELECT title FROM tasks WHERE id = ?').get(id)?.title, title);
  }
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
} finally {
  db.close();
}
'@

Invoke-InstalledApp 1
if (-not (Test-Path -LiteralPath $database -PathType Leaf)) { throw 'App did not create the isolated task database.' }
$fixture | node - $database seed
if ($LASTEXITCODE -ne 0) { throw 'Synthetic task could not be written.' }
Invoke-InstalledApp 2
$fixture | node - $database verify
if ($LASTEXITCODE -ne 0) { throw 'Synthetic task did not survive restart.' }
Write-Host 'PASS: NSIS installed, packaged app opened twice, and synthetic task survived restart.'
