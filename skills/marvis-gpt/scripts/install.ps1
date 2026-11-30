[CmdletBinding()]
param (
    [string]$Archive,
    [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'Programs\MarvisGPTConnector'),
    [switch]$NoShortcut
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$version = '0.3.0'
$archiveHash = 'db7ee2e482c1fd479f78b98d6724819e58df372026ec5bb7685fed8cbda9eccb'
$manifestHash = '901d46ec9884ae9bde17f0b5e5c13bb81ea29dd61f9ca83ba821a0f64415533f'
$name = "Marvis-GPT-Local-$version-Windows-x64.zip"
$url = "https://github.com/Lovenndme/marvis-gpt-skill/releases/download/v$version/$name"

function Assert-Content([string]$Root) {
    $manifest = Join-Path $Root 'manifest.sha256'
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $manifest).Hash -ne $manifestHash) { throw '安装目录的清单校验失败。' }
    foreach ($line in [IO.File]::ReadAllLines($manifest)) {
        if ($line -cnotmatch '^([0-9a-f]{64})  (.+)$') { throw '无效的文件清单。' }
        $expected = $Matches[1]
        $file = Join-Path $Root $Matches[2]
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne $expected) {
            throw ('文件校验失败，请保留现有目录并使用另一安装目录重试：' + $file)
        }
    }
}
$machine = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
if ($machine -ne 'AMD64') { throw '此安装包适用于 Windows x64。' }
$base = [IO.Directory]::CreateDirectory($InstallRoot).FullName
$target = Join-Path $base $version
if (-not (Test-Path -LiteralPath $target)) {
    $stage = [IO.Directory]::CreateDirectory((Join-Path $base ('stage-' + [guid]::NewGuid().ToString('N')))).FullName
    try {
        if ($Archive) { $inputZip = (Get-Item -LiteralPath $Archive).FullName }
        else {
            $inputZip = Join-Path $stage $name
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $inputZip
        }
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $inputZip).Hash -ne $archiveHash) { throw '下载包 SHA-256 校验失败。' }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $extract = Join-Path $stage 'extract'
        [IO.Compression.ZipFile]::ExtractToDirectory($inputZip, $extract)
        $ready = Join-Path $extract 'Marvis-GPT-Windows-x64'
        Assert-Content $ready
        try { [IO.Directory]::Move($ready, $target) }
        catch [IO.IOException] { if (-not (Test-Path -LiteralPath $target -PathType Container)) { throw } }
    } finally {
        $resolvedStage = (Get-Item -LiteralPath $stage).FullName
        if ([IO.Path]::GetDirectoryName($resolvedStage) -eq $base -and [IO.Path]::GetFileName($resolvedStage) -match '^stage-[0-9a-f]{32}$') {
            Remove-Item -LiteralPath $resolvedStage -Recurse -Force
        }
    }
}
Assert-Content $target
$launcher = Join-Path $target 'MarvisGPT.exe'
$linkFile = $null
if (-not $NoShortcut) {
    $programs = [Environment]::GetFolderPath([Environment+SpecialFolder]::Programs)
    $linkFile = Join-Path $programs 'Marvis 账号与模型.lnk'
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($linkFile)
    if ((Test-Path -LiteralPath $linkFile) -and $link.TargetPath -ne $launcher) {
        $existing = [IO.Path]::GetFullPath($link.TargetPath)
        if (-not $existing.StartsWith(($base.TrimEnd('\') + '\'),[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($existing) -ne 'MarvisGPT.exe') {
            throw '开始菜单有同名的其他快捷方式，请先为已有快捷方式改名。'
        }
    }
    $link.TargetPath = $launcher
    $link.WorkingDirectory = $target
    $link.Description = '打开本机 Marvis GPT 连接器的账号与模型'
    $link.Save()
    if ($shell.CreateShortcut($linkFile).TargetPath -ne $launcher) { throw '开始菜单快捷方式未能保存。' }
}
[ordered]@{version=$version;root=$target;runtime=(Join-Path $target 'runtime\node.exe');cli=(Join-Path $target 'app\agent.cjs');shortcut=$linkFile} | ConvertTo-Json -Compress
