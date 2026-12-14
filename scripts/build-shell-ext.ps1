# Builds native/shell-ext/CyberViewerShellExt.dll with MSVC.
#
# The DLL is loaded by explorer.exe, so it must be x64 to match the app's
# target and must not depend on a runtime that may be missing. /MT links the
# CRT statically for that reason.
#
# Usage:  powershell -ExecutionPolicy Bypass -File scripts/build-shell-ext.ps1
#         powershell -ExecutionPolicy Bypass -File scripts/build-shell-ext.ps1 -Clean
#         powershell -ExecutionPolicy Bypass -File scripts/build-shell-ext.ps1 -Test
#
# -Test also builds test-harness.exe and runs it against the fresh DLL. That is
# the only check that proves the handler actually works: the DLL can build and
# still fail at runtime (a wrong QueryInterface vtable, a missing export).

param(
    [switch]$Clean,
    [switch]$Test
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$srcDir   = Join-Path $repoRoot 'native\shell-ext'
$outDir   = Join-Path $srcDir 'build'
$outDll   = Join-Path $outDir 'CyberViewerShellExt.dll'

if ($Clean -and (Test-Path $outDir)) {
    Remove-Item $outDir -Recurse -Force
}
New-Item -ItemType Directory -Path $outDir -Force | Out-Null

# Locate vcvars64.bat through vswhere so the script works with any VS edition.
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (-not (Test-Path $vswhere)) {
    throw 'vswhere.exe not found. Install Visual Studio Build Tools with the C++ workload.'
}

$vsPath = & $vswhere -latest -products * `
    -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 `
    -property installationPath
if (-not $vsPath) {
    throw 'No Visual Studio installation with the MSVC x64 toolset was found.'
}

$vcvars = Join-Path $vsPath 'VC\Auxiliary\Build\vcvars64.bat'
if (-not (Test-Path $vcvars)) {
    throw "vcvars64.bat not found at $vcvars"
}

$cpp = Join-Path $srcDir 'CyberViewerShellExt.cpp'
$def = Join-Path $srcDir 'CyberViewerShellExt.def'
$rc  = Join-Path $srcDir 'CyberViewerShellExt.rc'

# Run cl inside the vcvars environment. A generated .bat avoids the quoting
# problems of passing a long argument list through cmd /c from PowerShell: a
# trailing backslash in /Fo would otherwise escape the closing quote.
$batPath = Join-Path $outDir 'build.bat'
$resFile = Join-Path $outDir 'CyberViewerShellExt.res'
$batLines = @(
    '@echo off'
    "call `"$vcvars`" >nul"
    'if errorlevel 1 exit /b 1'
    "rem The resource compiler is a separate step: cl does not accept .rc files."
    "rc.exe /nologo /fo `"$resFile`" `"$rc`""
    'if errorlevel 1 exit /b 1'
    "cl.exe /nologo /LD /O2 /MT /EHsc /utf-8 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX `"/Fo$outDir\\`" `"/Fe$outDll`" `"$cpp`" `"$resFile`" /link `"/DEF:$def`" ole32.lib shell32.lib shlwapi.lib user32.lib gdi32.lib windowscodecs.lib advapi32.lib uuid.lib"
)
Set-Content -Path $batPath -Value $batLines -Encoding ASCII

Write-Host "Building CyberViewerShellExt.dll (x64)..." -ForegroundColor Cyan
$output = cmd /c "`"$batPath`"" 2>&1
$exit = $LASTEXITCODE
$output | ForEach-Object { Write-Host $_ }

if ($exit -ne 0 -or -not (Test-Path $outDll)) {
    throw "Build failed with exit code $exit"
}

$size = (Get-Item $outDll).Length
Write-Host ("Built {0} ({1:N0} bytes)" -f $outDll, $size) -ForegroundColor Green

if ($Test) {
    # Build the harness against the same toolchain, then run it. The harness
    # exercises the handler through COM the way Explorer does, so a runtime
    # regression fails here instead of in a user's right-click menu.
    $harnessSrc = Join-Path $srcDir 'test-harness.cpp'
    $harnessExe = Join-Path $outDir 'test-harness.exe'
    $harnessObj = Join-Path $outDir 'harness-obj'

    New-Item -ItemType Directory -Path $harnessObj -Force | Out-Null

    $testBat = Join-Path $outDir 'test.bat'
    $testLines = @(
        '@echo off'
        "call `"$vcvars`" >nul"
        'if errorlevel 1 exit /b 1'
        "cl.exe /nologo /EHsc /MT /utf-8 /DUNICODE /D_UNICODE /DNOMINMAX `"/Fo$harnessObj\\`" `"/Fe$harnessExe`" `"$harnessSrc`" /link ole32.lib shell32.lib shlwapi.lib user32.lib gdi32.lib advapi32.lib windowscodecs.lib"
    )
    Set-Content -Path $testBat -Value $testLines -Encoding ASCII

    Write-Host 'Building test-harness.exe...' -ForegroundColor Cyan
    $buildOutput = cmd /c "`"$testBat`"" 2>&1
    $buildExit = $LASTEXITCODE
    $buildOutput | ForEach-Object { Write-Host $_ }
    if ($buildExit -ne 0 -or -not (Test-Path $harnessExe)) {
        throw "Harness build failed with exit code $buildExit"
    }

    # A real image from the repo, so the thumbnail path is exercised too.
    $sample = Join-Path $repoRoot 'assets\donate\qr-btc.png'
    if (-not (Test-Path $sample)) {
        $sample = (Get-ChildItem (Join-Path $repoRoot 'assets') -Recurse -Include *.png -ErrorAction SilentlyContinue |
                   Select-Object -First 1).FullName
    }
    if (-not $sample) { throw 'No sample image found under assets/ for the harness.' }

    Write-Host 'Running test-harness.exe...' -ForegroundColor Cyan
    # No 'invoke' argument: launching the app is not wanted in CI. The handler's
    # launch path is covered by the resolution checks and by manual QA.
    & $harnessExe $outDll $sample
    if ($LASTEXITCODE -ne 0) {
        throw "Harness reported failures (exit code $LASTEXITCODE)"
    }
    Write-Host 'Shell extension harness passed.' -ForegroundColor Green
}
