[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Local', 'Group')][string]$Mode,
    [switch]$NoBrowser,
    [switch]$Update
)
$ErrorActionPreference = 'Stop'

function Wait-Until([string]$Description, [scriptblock]$Check, [int]$Seconds = 120) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        if (& $Check) { return }
        Start-Sleep -Seconds 2
    } while ($timer.Elapsed.TotalSeconds -lt $Seconds)
    throw "Timed out waiting for $Description."
}

function Test-DockerEngine {
    $ErrorActionPreference = 'SilentlyContinue'
    docker.exe info --format '{{.ServerVersion}}' 2>$null | Out-Null
    return ($LASTEXITCODE -eq 0)
}

function Test-LocalCatalogue([string]$Base) {
    try {
        $json = curl.exe --noproxy '*' --fail --silent --connect-timeout 2 --max-time 5 "$Base/api/health"
        if ($LASTEXITCODE -ne 0) { return $false }
        $health = $json | ConvertFrom-Json
        return ($health.ok -eq $true -and $health.source -eq 'mongodb')
    } catch { return $false }
}

function Test-GroupSite([string]$Base) {
    $options = @('--silent', '--connect-timeout', '4', '--max-time', '10')
    $html = curl.exe @options --fail "$Base/group/login"
    if ($LASTEXITCODE -ne 0 -or ($html -join ' ') -notmatch '<form\s+action="/group/login"\s+method="post"') { return $false }
    $code = curl.exe @options --output NUL --write-out '%{http_code}' "$Base/api/health"
    return ($LASTEXITCODE -eq 0 -and $code -eq '401')
}

try {
    Get-Command docker.exe, curl.exe -ErrorAction Stop | Out-Null
    if (!(Test-DockerEngine)) {
        Write-Host 'Starting Docker Desktop...'
        docker.exe desktop start --detach
        if ($LASTEXITCODE -ne 0) { throw 'Docker Desktop could not start.' }
        Wait-Until 'the Docker engine' { Test-DockerEngine }
    }

    # Start the installed project in place, with its existing database volume and photo mount.
    $project = 'waiting-home-ui-merge-qa'
    $compose = Join-Path $PSScriptRoot '..\..\compose.yaml'
    Write-Host 'Starting the local catalogue and MongoDB...'
    docker.exe compose --file $compose --project-name $project start mongo app
    if ($LASTEXITCODE -ne 0) { throw "Could not start the existing $project deployment." }
    $appName = $project + '-app-1'
    $app = (docker.exe inspect $appName | ConvertFrom-Json)[0]
    $bindings = @($app.HostConfig.PortBindings.'8047/tcp')
    $primary = @($bindings | Where-Object { $_.HostPort -ne '8141' })
    if ($LASTEXITCODE -ne 0 -or $primary.Count -ne 1 -or $primary[0].HostPort -notmatch '^\d+$' -or
        @($bindings | Where-Object { $_.HostIp -ne '127.0.0.1' }).Count -gt 0) {
        throw 'Could not identify the installed local catalogue port.'
    }
    $origin = 'http://127.0.0.1:' + $primary[0].HostPort
    if ($Update) {
        # Keep the existing photo bind and primary port when rebuilding only the app.
        $archive = @($app.Mounts | Where-Object { $_.Destination -eq '/app/archive' -and $_.Type -eq 'bind' -and !$_.RW })
        if ($archive.Count -ne 1 -or !(Test-Path -LiteralPath $archive[0].Source -PathType Container)) {
            throw 'The installed photo archive could not be located.'
        }
        $env:ADOPTION_ARCHIVE_DIR = $archive[0].Source
        $env:DEMO_PORT = $primary[0].HostPort
        $preview = Join-Path $PSScriptRoot 'compose.preview.yaml'
        Write-Host 'Building the current version for the local and preview addresses...'
        docker.exe compose --project-name $project --file $compose --file $preview up -d --build --no-deps app
        if ($LASTEXITCODE -ne 0) { throw 'The catalogue update failed.' }
    }
    Wait-Until 'the local catalogue and MongoDB' { Test-LocalCatalogue $origin }
    $expected = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot '..\..\static\index.html') -Algorithm SHA256).Hash
    $actual = docker.exe exec $appName sha256sum /app/static/index.html
    if ($LASTEXITCODE -ne 0) { throw 'Could not verify the running version.' }
    if (($actual -split ' ')[0] -ne $expected) {
        if ($Update) { throw 'The running app does not match the updated version.' }
        Write-Warning 'The running version differs from this checkout. Use -Update to deploy the current files.'
    }

    if ($Mode -eq 'Group') {
        $task = Get-ScheduledTask -TaskName 'WaitingForHome-StableGroupRelay'
        $publicHostArg = [regex]::Match(($task.Actions.Arguments -join ' '), '(?:^|\s)-PublicHost\s+"?([a-z2-7]{26}\.srv\.us)"?(?:\s|$)')
        if (!$publicHostArg.Success) { throw 'The group relay task has no configured fixed hostname.' }
        $origin = 'https://' + $publicHostArg.Groups[1].Value
        $gateway = Join-Path $env:LOCALAPPDATA 'WaitingForHome\stable-group\Start-StableGroup.ps1'
        Write-Host 'Starting the group gateway and checking public access...'
        & $gateway -Origin $origin | Out-Host
        $images = @(docker.exe inspect --format '{{.Image}}' $appName waiting-home-stable-group)
        if ($LASTEXITCODE -ne 0 -or $images.Count -ne 2 -or $images[0] -ne $images[1]) {
            throw 'The group gateway and local catalogue are running different images.'
        }
        if ($task.State -ne 'Running') { Start-ScheduledTask -InputObject $task }
        Wait-Until "the protected group site at $origin" { Test-GroupSite $origin }
    }

    $url = "$origin/#home"
    Write-Host "Ready: $url"
    if (!$NoBrowser) { Start-Process -FilePath $url }
} catch {
    Write-Host ("Demo could not open: " + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
