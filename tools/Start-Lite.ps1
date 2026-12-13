# Local photo-free demo for Windows PowerShell 5.1+. Never change the installed group host.
[CmdletBinding()]
param([switch]$NoBrowser, [switch]$Update, [switch]$Stop)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$compose = @('compose', '--project-name', 'wfh-lite', '--file', (Join-Path $root 'compose.lite.yaml'))

function Test-LiteDocker {
    $ErrorActionPreference = 'SilentlyContinue'
    docker.exe info --format '{{.ServerVersion}}' 2>$null | Out-Null
    return ($LASTEXITCODE -eq 0)
}

function Get-LitePort {
    # Reuse the existing binding before checking free ports, even after a previous conflict.
    $id = docker.exe @compose ps --status running --quiet app
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the lite project.' }
    if ($id) {
        $binding = docker.exe @compose port app 8047
        if ($LASTEXITCODE -ne 0 -or $binding -notmatch '^127\.0\.0\.1:(\d+)$') {
            throw 'Cannot verify that the lite service is local-only.'
        }
        return [int]$Matches[1]
    }
    foreach ($port in 8047..8146) {
        $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
        try {
            $listener.ExclusiveAddressUse = $true
            $listener.Start()
            return $port
        } catch [Net.Sockets.SocketException] {
            continue
        } finally { $listener.Stop() }
    }
    throw 'No free local port in 8047-8146.'
}

function Test-LiteCatalogue([int]$Port) {
    try {
        $response = curl.exe --noproxy '*' --fail --silent --connect-timeout 2 --max-time 5 "http://127.0.0.1:$Port/api/health"
        if ($LASTEXITCODE -ne 0) { return $false }
        $health = $response | ConvertFrom-Json
        return ($health.ok -eq $true -and $health.source -eq 'mongodb')
    } catch { return $false }
}

try {
    if (!(Get-Command docker.exe -ErrorAction SilentlyContinue)) {
        throw 'Install and open Docker Desktop first: https://www.docker.com/products/docker-desktop/'
    }
    Get-Command curl.exe -ErrorAction Stop | Out-Null
    $endpoint = docker.exe context inspect --format '{{.Endpoints.docker.Host}}'
    if ($LASTEXITCODE -ne 0 -or $endpoint -notlike 'npipe:////./pipe/*' -or
        ($env:DOCKER_HOST -and $env:DOCKER_HOST -notlike 'npipe:////./pipe/*')) {
        throw 'Select the local Docker Desktop context (Linux containers) first.'
    }
    if (!(Test-LiteDocker)) {
        if ($Stop) { throw 'Docker is not running. No containers were changed.' }
        Write-Host 'Starting Docker Desktop...'
        $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
        if (Test-Path -LiteralPath $desktop) {
            Start-Process -FilePath $desktop -WindowStyle Hidden
        } else {
            docker.exe desktop start --detach
            if ($LASTEXITCODE -ne 0) { throw 'Please open Docker Desktop and retry.' }
        }
        $timer = [Diagnostics.Stopwatch]::StartNew()
        while (!(Test-LiteDocker)) {
            if ($timer.Elapsed.TotalSeconds -gt 180) { throw 'Please finish Docker Desktop setup and retry.' }
            Start-Sleep -Seconds 2
        }
    }
    docker.exe compose version | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose v2 or newer is required.' }
    if ($Stop) {
        docker.exe @compose stop
        if ($LASTEXITCODE -ne 0) { throw 'Could not stop the lite demo.' }
        Write-Host 'Lite demo stopped. Local accounts and catalogue retained.'
        exit 0
    }

    $env:DEMO_PORT = Get-LitePort
    $url = "http://localhost:$env:DEMO_PORT/#home"
    Write-Host "Waiting for Home - Lite | $url"
    Write-Host 'Starting MongoDB and the app. The first build needs internet. No photo packs are downloaded.'
    $options = @('up', '-d')
    if ($Update) { $options += '--build' }
    docker.exe @compose @options
    if ($LASTEXITCODE -ne 0) { throw 'Startup failed. Check Docker Desktop, the internet connection and the output above.' }
    $published = docker.exe @compose port app 8047
    if ($LASTEXITCODE -ne 0 -or $published -ne "127.0.0.1:$env:DEMO_PORT") {
        throw 'The lite service did not bind the expected local port.'
    }

    Write-Host 'Checking the catalogue...'
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (!(Test-LiteCatalogue $env:DEMO_PORT)) {
        if ($timer.Elapsed.TotalSeconds -gt 180) {
            docker.exe @compose logs --tail 20 app
            throw 'Timed out waiting for the catalogue.'
        }
        Start-Sleep -Seconds 2
    }
    Write-Host "Ready: $url"
    if (!$NoBrowser) { Start-Process -FilePath $url }
} catch {
    Write-Host ("Lite demo: " + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
