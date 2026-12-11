param([string]$PreviousVersion = '0.1.127')
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Run this installer test only on a disposable GitHub-hosted Windows runner.'
}
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$next = (Get-Content (Join-Path $desktop 'package.json') -Raw | ConvertFrom-Json).version
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\MAZETTO Desktop'
$installedExe = Join-Path $installDir 'MAZETTO Desktop.exe'
$previousCopy = "$installDir.previous-$PreviousVersion"
$appData = Join-Path $env:APPDATA 'mazetto-desktop'
$fixture = Join-Path $appData 'ci-keep-app-data.txt'
$download = Join-Path $env:RUNNER_TEMP "MAZETTO-Desktop-$PreviousVersion-x64.exe"
$candidate = Join-Path $desktop "release\MAZETTO-Desktop-$next-x64.exe"
$base = "https://github.com/ibrohimov0521/Mazetto-Food/releases/download/desktop-v$PreviousVersion"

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
New-Item -ItemType Directory -Path $appData -Force | Out-Null
'legacy-settings-marker' | Set-Content -LiteralPath $fixture -NoNewline

Invoke-Installer $candidate
Assert-Version $installedExe $next
if ($PreviousVersion -in @('0.1.115','0.1.116','0.1.117','0.1.118','0.1.119','0.1.120','0.1.121','0.1.127','0.1.128','0.2.0','0.2.1','0.2.2','0.2.3','0.2.4')) {
  Assert-Version (Join-Path $previousCopy 'MAZETTO Desktop.exe') $PreviousVersion
}
if ((Get-Content -LiteralPath $fixture -Raw) -cne 'legacy-settings-marker') { throw 'Existing app data was not preserved' }
Write-Host "Windows in-place upgrade $PreviousVersion -> $next passed; app data retained."
