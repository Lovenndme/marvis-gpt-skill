$ErrorActionPreference = 'Stop'
$rootDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw 'Windows .NET Framework 4.x compiler is required.' }
$binDir = Join-Path $rootDir 'bin'
[IO.Directory]::CreateDirectory($binDir) | Out-Null
& $compiler /nologo /codepage:65001 /target:exe /optimize+ /reference:System.Security.dll "/out:$binDir\Vault.exe" (Join-Path $PSScriptRoot 'Vault.cs')
if ($LASTEXITCODE -ne 0) { throw 'Vault compilation failed.' }
& $compiler /nologo /codepage:65001 /target:winexe /optimize+ /reference:System.Windows.Forms.dll "/out:$rootDir\MarvisGPT.exe" (Join-Path $PSScriptRoot 'Launcher.cs')
if ($LASTEXITCODE -ne 0) { throw 'Connector compilation failed.' }
& $compiler /nologo /codepage:65001 /target:winexe /optimize+ /reference:System.Drawing.dll /reference:System.Windows.Forms.dll "/out:$binDir\MarvisTray.exe" (Join-Path $PSScriptRoot 'Tray.cs')
if ($LASTEXITCODE -ne 0) { throw 'Tray compilation failed.' }
$tests=@(Get-ChildItem -LiteralPath (Join-Path $rootDir 'tests') -Filter '*.test.cjs' -File | ForEach-Object {$_.FullName})
& (Join-Path $rootDir 'runtime\node.exe') --test @tests
if ($LASTEXITCODE -ne 0) { throw 'Connector self-tests failed.' }
