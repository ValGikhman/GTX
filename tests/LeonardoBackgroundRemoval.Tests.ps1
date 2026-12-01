# All Leonardo requests and image downloads use a simulated HTTP transport.
$ErrorActionPreference = 'Stop'
$repoPath = Split-Path $PSScriptRoot -Parent
$binPath = Join-Path $repoPath 'bin'
$testDirectory = Join-Path ([IO.Path]::GetTempPath()) ('gtx-leonardo-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($testDirectory)
try {
    $exePath = Join-Path $testDirectory 'LeonardoBackgroundRemovalTests.exe'
    $jsonPath = Join-Path $testDirectory 'Newtonsoft.Json.dll'
    Copy-Item -LiteralPath (Join-Path $binPath 'Newtonsoft.Json.dll') -Destination $jsonPath
    $providerPath = Join-Path $repoPath 'Common/LeonardoBackgroundRemoval.cs'
    $testPath = Join-Path $PSScriptRoot 'leonardo-background-removal.cs'
    & (Join-Path $binPath 'roslyn/csc.exe') /nologo /target:exe /r:System.Net.Http.dll "/r:$jsonPath" "/out:$exePath" $providerPath $testPath
    if ($LASTEXITCODE -ne 0) { throw 'Leonardo background-removal regression compilation failed.' }

    & $exePath
    if ($LASTEXITCODE -ne 0) { throw 'Leonardo background-removal regressions failed.' }
}
finally {
    $temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    $resolvedTestDirectory = [IO.Path]::GetFullPath($testDirectory)
    if (!$resolvedTestDirectory.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase) -or
        [IO.Path]::GetFileName($resolvedTestDirectory) -notmatch '^gtx-leonardo-[a-f0-9]{32}$') {
        throw 'Refusing cleanup outside the isolated Leonardo test directory.'
    }
    Remove-Item -LiteralPath $resolvedTestDirectory -Recurse -Force
}
