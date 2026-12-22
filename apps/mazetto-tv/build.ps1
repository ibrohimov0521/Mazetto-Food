[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$AndroidJar,
    [Parameter(Mandatory)][string]$BuildTools,
    [Parameter(Mandatory)][string]$JavaHome,
    [string]$JsonTestJar,
    [string]$Output = (Join-Path $PSScriptRoot 'build/Mazetto-TV-unsigned.apk')
)
$ErrorActionPreference = 'Stop'
function Run-Native {
    param([string]$File, [string[]]$Arguments)
    & $File @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Build command failed: $File ($LASTEXITCODE)" }
}
$platform = (Resolve-Path -LiteralPath $AndroidJar).Path
$tools = (Resolve-Path -LiteralPath $BuildTools).Path
$env:JAVA_HOME = (Resolve-Path -LiteralPath $JavaHome).Path
$java = Join-Path $env:JAVA_HOME 'bin/java.exe'
$javac = Join-Path $env:JAVA_HOME 'bin/javac.exe'
$jar = Join-Path $env:JAVA_HOME 'bin/jar.exe'
$src = Join-Path $PSScriptRoot 'src/main'
$files = @(Get-ChildItem "$src/java/uz/mazettofood/tv/*.java" | ForEach-Object FullName)
$work = Join-Path ([System.IO.Path]::GetTempPath()) ('mazetto-tv-build-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path "$work/classes","$work/dex","$work/unit" -Force | Out-Null
try {
    Run-Native $javac @('-encoding','UTF-8','--release','8','-d',"$work/unit","$src/java/uz/mazettofood/tv/ReadyChime.java","$src/java/uz/mazettofood/tv/ReadyVoice.java","$src/java/uz/mazettofood/tv/ReadySoundPolicy.java","$PSScriptRoot/test/ReadyChimeTest.java")
    Run-Native $java @('-cp',"$work/unit",'uz.mazettofood.tv.ReadyChimeTest',"$src/res/raw/ready_uz.pcm")
    Run-Native $javac @('-encoding','UTF-8','--release','8','-d',"$work/unit",
        "$src/java/uz/mazettofood/tv/ReadyRepeat.java","$PSScriptRoot/test/ReadyRepeatTest.java")
    Run-Native $java @('-cp',"$work/unit",'uz.mazettofood.tv.ReadyRepeatTest')
    Run-Native $javac @('-encoding','UTF-8','--release','8','-d',"$work/unit",
        "$src/java/uz/mazettofood/tv/BoardDisplay.java","$PSScriptRoot/test/BoardDisplayTest.java")
    Run-Native $java @('-cp',"$work/unit",'uz.mazettofood.tv.BoardDisplayTest')
    $audioModel = @(Get-ChildItem "$PSScriptRoot/test/audio-model" -Recurse -File -Filter '*.java' |
        ForEach-Object FullName)
    Run-Native $javac (@('-encoding','UTF-8','--release','8','-d',"$work/unit",
        "$src/java/uz/mazettofood/tv/TvSound.java",
        "$src/java/uz/mazettofood/tv/ReadyVoice.java","$src/java/uz/mazettofood/tv/ReadyRepeat.java") + $audioModel)
    Run-Native $java @('-cp',"$work/unit",'uz.mazettofood.tv.TvVoiceLoadTest',"$src/res/raw/ready_uz.pcm")
    if ($JsonTestJar) {
        $json = (Resolve-Path -LiteralPath $JsonTestJar).Path
        Run-Native $javac @('-encoding','UTF-8','--release','8','-classpath',$json,'-d',"$work/unit",
            "$src/java/uz/mazettofood/tv/TvApi.java","$PSScriptRoot/test/TvApiEnvelopeTest.java")
        Run-Native $java @('-cp',"$work/unit;$json",'uz.mazettofood.tv.TvApiEnvelopeTest')
    }
    Run-Native $javac @('-encoding','UTF-8','--release','8','-classpath',"$work/unit",'-d',"$work/unit",
        "$src/java/uz/mazettofood/tv/BoardTicket.java","$PSScriptRoot/test/BoardTicketTest.java")
    Run-Native $java @('-cp',"$work/unit",'uz.mazettofood.tv.BoardTicketTest')
    Run-Native "$tools/aapt2.exe" @('compile','--dir',"$src/res",'-o',"$work/resources.zip")
    Run-Native "$tools/aapt2.exe" @('link','-o',"$work/base.apk",'-I',$platform,'--manifest',"$src/AndroidManifest.xml","$work/resources.zip")
    Run-Native $javac (@('-encoding','UTF-8','--release','8','-Xlint:all','-classpath',$platform,'-d',"$work/classes") + $files)
    Run-Native $jar @('cf',"$work/tv.jar",'-C',"$work/classes",'.')
    Run-Native "$tools/d8.bat" @('--release','--min-api','26','--lib',$platform,'--output',"$work/dex","$work/tv.jar")
    Run-Native $jar @('uf',"$work/base.apk",'-C',"$work/dex",'classes.dex')
    $destination = [System.IO.Path]::GetFullPath($Output)
    New-Item -Path (Split-Path -Parent $destination) -ItemType Directory -Force | Out-Null
    Run-Native "$tools/zipalign.exe" @('-f','-P','16','4',"$work/base.apk",$destination)
    Run-Native "$tools/zipalign.exe" @('-c','-P','16','4',$destination)
    Run-Native "$tools/aapt2.exe" @('dump','badging',$destination)
    Get-FileHash -LiteralPath $destination -Algorithm SHA256
} finally {
    $temp = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
    $resolved = (Resolve-Path -LiteralPath $work).Path
    if ($resolved.StartsWith($temp, [System.StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $resolved) -match '^mazetto-tv-build-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
