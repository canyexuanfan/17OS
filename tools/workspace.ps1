param(
    [Parameter(Position = 0, Mandatory)]
    [ValidateSet('install', 'start', 'test', 'market-live', 'paths', 'resources', 'package')]
    [string] $Task,
    [string] $ElectronPath,
    [ValidatePattern('(?-i)\A[a-z0-9][a-z0-9-]{0,47}\z')]
    [string] $Profile,
    [switch] $ShowInactive,
    [switch] $IgnoreMemoryGate
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$volumeLetter = [IO.Path]::GetPathRoot($root).TrimEnd([IO.Path]::DirectorySeparatorChar, ':')
if (-not $volumeLetter) {
    throw "Unable to determine workspace volume root for: $root"
}

$workspace = Join-Path $root '.workspace'
$cache = Join-Path $workspace 'cache'
$paths = [ordered]@{
    TMP = Join-Path $workspace 'tmp'
    TEMP = Join-Path $workspace 'tmp'
    TMPDIR = Join-Path $workspace 'tmp'
    npm_config_cache = Join-Path $cache 'npm'
    electron_config_cache = Join-Path $cache 'electron'
    ELECTRON_CACHE = Join-Path $cache 'electron'
    ELECTRON_BUILDER_CACHE = Join-Path $cache 'electron-builder'
    CARGO_HOME = Join-Path $cache 'cargo'
    CARGO_TARGET_DIR = Join-Path $workspace 'build/cargo'
}
foreach ($directory in @($root, $workspace, $cache, (Join-Path $workspace 'build')) + @($paths.Values)) {
    if (Test-Path -LiteralPath $directory) {
        $entry = Get-Item -LiteralPath $directory -Force
        if (!$entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Invalid managed directory: $directory"
        }
    }
}
if ($Task -ne 'start' -and ($ElectronPath -or $Profile -or $ShowInactive)) {
    throw '-ElectronPath, -Profile and -ShowInactive apply to start'
}

if ($IgnoreMemoryGate -and $Task -ne 'package') { throw '-IgnoreMemoryGate applies to package' }

$startArguments = @()
if ($Profile) { $startArguments += "--profile=$Profile" }
if ($ShowInactive) { $startArguments += '--show-inactive' }
function Get-ReleaseResources {
    $memory = Get-CimInstance -ClassName Win32_PerfFormattedData_PerfOS_Memory
    if (!$memory.CommitLimit -or !$memory.AvailableBytes) { throw 'Windows resource values unavailable' }
    $result = [ordered]@{
        volumeFree = [IO.DriveInfo]::new($volumeLetter).AvailableFreeSpace
        physicalFree = [long]$memory.AvailableBytes
        commitFree = ([long]$memory.CommitLimit - [long]$memory.CommittedBytes)
        compilers = @(Get-Process cargo,rustc,cl,link,csc,msbuild,makensis -ErrorAction SilentlyContinue).Count
    }
    $result.memoryPassed = $result.physicalFree -ge 512MB -and $result.commitFree -ge 1GB
    $result.memoryOverride = $IgnoreMemoryGate.IsPresent
    $result.passed = $result.volumeFree -ge 7GB -and ($result.memoryPassed -or $result.memoryOverride) -and
        $result.compilers -eq 0
    return $result
}
$environmentBefore = @{}
foreach ($name in @($paths.Keys) + @('PATH')) {
    $environmentBefore[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
Push-Location -LiteralPath $root
try {
    foreach ($name in $paths.Keys) {
        [Environment]::SetEnvironmentVariable($name, $paths[$name], 'Process')
    }
    $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
    if (!(Get-Command rustc.exe -CommandType Application -ErrorAction SilentlyContinue) -and
        (Test-Path -LiteralPath (Join-Path $cargoBin 'rustc.exe') -PathType Leaf)) {
        [Environment]::SetEnvironmentVariable('PATH', "$cargoBin;$($environmentBefore['PATH'])", 'Process')
    }
    $null = [IO.Directory]::CreateDirectory($paths.TMP)
    if ($Task -ne 'start' -or !$ElectronPath) {
        $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
        $npmHome = Split-Path -Parent (Get-Command npm.cmd -CommandType Application | Select-Object -First 1).Source
        $npm = Join-Path $npmHome 'node_modules/npm/bin/npm-cli.js'
        if (!(Test-Path -LiteralPath $npm -PathType Leaf)) { throw "npm CLI not found: $npm" }
    }
    $code = 0
    switch ($Task) {
        'install' {
            $drive = [IO.DriveInfo]::new($volumeLetter)
            if ($drive.AvailableFreeSpace -lt 7GB) { throw "${volumeLetter}: has insufficient space for managed dependency installation" }
            & $node $npm ci --no-audit --no-fund --fetch-retries=1 --fetch-timeout=20000
            $code = $LASTEXITCODE
            if ($code -eq 0) {
                & $node (Join-Path $root 'node_modules/electron/install.js')
                $code = $LASTEXITCODE
            }
        }
        'start' {
            if ($ElectronPath) {
                $launch = @{
                    FilePath = (Resolve-Path -LiteralPath $ElectronPath).ProviderPath
                    ArgumentList = @('.') + $startArguments
                    WorkingDirectory = $root
                    PassThru = $true
                }
                if ($ShowInactive) { $launch.WindowStyle = 'Hidden' }
                $electron = Start-Process @launch
                $electron.WaitForExit()
                $code = $electron.ExitCode
            } else {
                & $node (Join-Path $root 'tools/start-desktop.mjs') @startArguments
                $code = $LASTEXITCODE
            }
        }
        'test' {
            & $node $npm test
            $code = $LASTEXITCODE
        }
        'market-live' {
            & $node $npm run market:live
            $code = $LASTEXITCODE
        }
        'resources' {
            Get-ReleaseResources | ConvertTo-Json -Compress
        }
        'package' {
            $resources = Get-ReleaseResources
            $resources | ConvertTo-Json -Compress
            if (!$resources.passed) { throw 'Windows release resource check failed' }
            $oldRelease = [Environment]::GetEnvironmentVariable('S17_WINDOWS_BUILD', 'Process')
            try {
                [Environment]::SetEnvironmentVariable('S17_WINDOWS_BUILD', '1', 'Process')
                & $node (Join-Path $root 'tools/package-windows.mjs')
                $code = $LASTEXITCODE
            } finally {
                [Environment]::SetEnvironmentVariable('S17_WINDOWS_BUILD', $oldRelease, 'Process')
            }
        }
        'paths' {
            $effectiveNpm = & $node $npm config get cache
            $code = $LASTEXITCODE
            if ($code -ne 0 -or $effectiveNpm -ne $paths.npm_config_cache) {
                throw "npm cache mismatch: $effectiveNpm"
            }
            [ordered]@{root = $root; effectiveNpm = $effectiveNpm; paths = $paths} | ConvertTo-Json -Depth 3
        }
    }
} finally {
    foreach ($name in $environmentBefore.Keys) {
        [Environment]::SetEnvironmentVariable($name, $environmentBefore[$name], 'Process')
    }
    Pop-Location
}
exit $code
