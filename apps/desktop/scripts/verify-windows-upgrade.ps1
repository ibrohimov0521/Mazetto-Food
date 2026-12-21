param([string]$PreviousVersion, [ValidateRange(0, 10)][int]$BaselineIndex = 0)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Run this installer test only on a disposable GitHub-hosted Windows runner.'
}
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$next = (Get-Content (Join-Path $desktop 'package.json') -Raw | ConvertFrom-Json).version
if (!$PreviousVersion) {
  $tags = git ls-remote --tags --refs origin 'refs/tags/desktop-v*'
  if ($LASTEXITCODE -ne 0) { throw 'Cannot list published Desktop versions' }
  $prior = @($tags | ForEach-Object {
    if ($_ -match 'refs/tags/desktop-v(\d+\.\d+\.\d+)$') { [version]$Matches[1] }
  } | Where-Object { $_ -lt [version]$next } | Sort-Object -Descending)
  if ($prior.Count -eq 0) { throw "No published Desktop baseline older than $next" }
  $PreviousVersion = $prior[[Math]::Min($BaselineIndex, $prior.Count - 1)].ToString()
}
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\MAZETTO Desktop'
$installedExe = Join-Path $installDir 'MAZETTO Desktop.exe'
$previousCopy = "$installDir.previous-upgrade"
$appData = Join-Path $env:APPDATA 'mazetto-desktop'
$fixture = Join-Path $appData 'ci-keep-app-data.txt'
$runtime = Join-Path $appData 'runtime'
$offlineFixture = Join-Path $runtime 'ci-keep-offline-data.txt'
$download = Join-Path $env:RUNNER_TEMP "MAZETTO-Desktop-$PreviousVersion-x64.exe"
$candidate = Join-Path $desktop "release\MAZETTO-Desktop-$next-x64.exe"
$base = "https://github.com/ibrohimov0521/Mazetto-Food/releases/download/desktop-v$PreviousVersion"

$candidateMetadata = Get-Content -LiteralPath (Join-Path $desktop 'release\latest.yml') -Raw
$candidateVersion = [regex]::Match($candidateMetadata, '(?m)^version:\s*(\S+)').Groups[1].Value
$candidateSha512 = [regex]::Match($candidateMetadata, '(?m)^sha512:\s*(\S+)').Groups[1].Value
$expectedName = [IO.Path]::GetFileName($candidate)
$candidatePath = [regex]::Match($candidateMetadata, '(?m)^path:\s*(\S+)').Groups[1].Value
if ($candidateVersion -cne $next -or $candidatePath -cne $expectedName -or !$candidateSha512) {
  throw 'Installer and candidate updater metadata do not describe the same release.'
}
$candidateHex = (Get-FileHash -LiteralPath $candidate -Algorithm SHA512).Hash
if ([Convert]::ToBase64String([Convert]::FromHexString($candidateHex)) -cne $candidateSha512) {
  throw 'Candidate installer does not match its own published updater digest.'
}

function Invoke-Installer([string]$File) {
  $process = Start-Process -FilePath $File -ArgumentList @('/S','/currentuser') -WindowStyle Hidden -PassThru
  if (!$process.WaitForExit(150000)) {
    $process.Kill()
    throw "Installer timed out: $File"
  }
  if ($process.ExitCode -ne 0) { throw "Installer exited with code $($process.ExitCode): $File" }
}

function Assert-Version([string]$Executable, [string]$Expected) {
  $actual = (Get-Item -LiteralPath $Executable).VersionInfo.ProductVersion
  if ($actual -notin @($Expected, "$Expected.0")) {
    throw "Expected installed version $Expected, found $actual"
  }
}

function Assert-AppData {
  node (Join-Path $desktop 'test/windows-upgrade-fixture.mjs') --verify $appData
  if ($LASTEXITCODE -ne 0) { throw 'Printer settings or pending offline sale did not survive the update.' }
  if ((Get-Content -LiteralPath $fixture -Raw) -cne 'legacy-settings-marker' -or
      (Get-Content -LiteralPath $offlineFixture -Raw) -cne 'offline-sales-marker') {
    throw 'Existing settings or offline data was not preserved'
  }
}

if ((Test-Path -LiteralPath $installDir) -or (Test-Path -LiteralPath $appData)) {
  throw 'The Windows runner is not clean; refusing to overwrite its installation or app data.'
}
$metadataFile = Join-Path $env:RUNNER_TEMP "mazetto-$PreviousVersion-latest.yml"
Invoke-WebRequest "$base/latest.yml" -OutFile $metadataFile
$metadata = Get-Content -LiteralPath $metadataFile -Raw
$expected = [regex]::Match($metadata, '(?m)^sha512:\s*(\S+)').Groups[1].Value
if ([string]::IsNullOrWhiteSpace($expected)) { throw "Missing published checksum for $PreviousVersion" }
Invoke-WebRequest "$base/MAZETTO-Desktop-$PreviousVersion-x64.exe" -OutFile $download
$hex = (Get-FileHash -LiteralPath $download -Algorithm SHA512).Hash
if ([Convert]::ToBase64String([Convert]::FromHexString($hex)) -cne $expected) { throw 'Baseline installer checksum mismatch' }

Invoke-Installer $download
Assert-Version $installedExe $PreviousVersion
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
'legacy-settings-marker' | Set-Content -LiteralPath $fixture -NoNewline
'offline-sales-marker' | Set-Content -LiteralPath $offlineFixture -NoNewline

$qa = Join-Path $desktop 'test/windows-update-handoff.qa.mjs'
node $qa $installedExe $candidate $next $appData
if ($LASTEXITCODE -ne 0) { throw "In-app upgrade from $PreviousVersion failed" }
Assert-Version $installedExe $next
Assert-Version (Join-Path $previousCopy 'MAZETTO Desktop.exe') $PreviousVersion
Assert-AppData
Write-Host "Windows in-app upgrade $PreviousVersion -> $next passed; app data, printer settings and the pending offline sale retained."

Invoke-Installer $candidate
Assert-Version $installedExe $next
Assert-Version (Join-Path $previousCopy 'MAZETTO Desktop.exe') $PreviousVersion
Assert-Version (Join-Path "$previousCopy-1" 'MAZETTO Desktop.exe') $next
Assert-AppData
Write-Host "Windows manual in-place reinstall of $next passed; both rollback folders and app data, printer settings and the pending offline sale retained."
