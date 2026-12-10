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

function Assert-FixtureTasks([string]$File, [string]$Phase) {
    $query = @'
const assert = require('node:assert/strict');
const { dirname, join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const [file, phase] = process.argv.slice(2);
const db = new DatabaseSync(file, { readOnly: true });
try {
  const expected = [['Synthetic task A', '2026-12-21', 1], ['Synthetic task B', '2026-12-22', 0]];
  if (phase === 'original') expected.push(['Synthetic task after backup', null, 0]);
  expected.sort((a, b) => a[0] < b[0] ? -1 : 1);
  assert.deepEqual(db.prepare('SELECT title, due_date, completed FROM tasks ORDER BY title').all().map(row => [row.title, row.due_date, row.completed]), expected);
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
} finally {
  db.close();
}
const calendar = new DatabaseSync(join(dirname(file), 'study-anchor-calendar.sqlite'), { readOnly: true });
try {
  assert.deepEqual(calendar.prepare('SELECT title, day, start_minute FROM fixed_events ORDER BY day').all().map(row => [row.title, row.day, row.start_minute]), [
    ['Synthetic event A', '2026-12-21', 540], ['Synthetic event B', '2026-12-22', 630]
  ]);
  assert.equal(calendar.prepare('PRAGMA quick_check').get().quick_check, 'ok');
} finally {
  calendar.close();
}
'@
    $query | node - $File $Phase
    if ($LASTEXITCODE -ne 0) { throw "Installed app profile did not match the expected $Phase tasks." }
}

Invoke-InstalledApp 1
if (-not (Test-Path -LiteralPath $database -PathType Leaf)) { throw 'App did not create the isolated task database.' }
$env:STUDY_ANCHOR_INSTALL_SMOKE_ROOT = $root
try {
    & npm.cmd exec -- vitest run src/main/installed-recovery-fixture.test.ts
    if ($LASTEXITCODE -ne 0) { throw 'Failed to construct the verified isolated recovery profile.' }
} finally {
    Remove-Item Env:STUDY_ANCHOR_INSTALL_SMOKE_ROOT -ErrorAction SilentlyContinue
}
Invoke-InstalledApp 2
Assert-FixtureTasks $database 'original'

# A fresh startup of the restored profile, not a new blank directory or the active profile.
$restored = Join-Path $root 'Synthetic Restored Profile'
$diagnostics = Join-Path $restored 'study-anchor-diagnostics.jsonl'
$env:STUDY_ANCHOR_USER_DATA_DIR = $restored
Invoke-InstalledApp 1
Invoke-InstalledApp 2
Assert-FixtureTasks (Join-Path $restored 'study-anchor-tasks.sqlite') 'restored'
Assert-FixtureTasks $database 'original'
$env:STUDY_ANCHOR_INSTALL_SMOKE_ROOT = $root
$env:STUDY_ANCHOR_INSTALL_SMOKE_VERIFY = '1'
try {
    & npm.cmd exec -- vitest run src/main/installed-recovery-fixture.test.ts
    if ($LASTEXITCODE -ne 0) { throw 'Knowledge search, source passage or review progress did not survive restart.' }
} finally {
    Remove-Item Env:STUDY_ANCHOR_INSTALL_SMOKE_ROOT, Env:STUDY_ANCHOR_INSTALL_SMOKE_VERIFY -ErrorAction SilentlyContinue
}
Write-Host 'PASS: installed NSIS app reopened the original and verified restored profiles; CSV and ICS imports, deduplication, completion, knowledge search, review progress and restore isolation verified.'
