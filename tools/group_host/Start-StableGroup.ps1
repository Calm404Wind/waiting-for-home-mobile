[CmdletBinding()]
param([Parameter(Mandatory)][string]$Origin)
$ErrorActionPreference = 'Stop'
$Origin = $Origin.TrimEnd('/')
if ($Origin -cnotmatch '^https://(?:[a-z0-9]+(?:-[a-z0-9]+)*-8062\.[a-z0-9]+\.devtunnels\.ms|[a-z2-7]{26}\.srv\.us)$') {
    throw 'Expected an HTTPS Dev Tunnels port 8062 hostname or a key-derived srv.us hostname.'
}
$publicName = ([uri]$Origin).Host
$gateName = 'waiting-home-stable-group'
$priorName = "$gateName-previous"
$ownerKey = 'org.waiting-for-home.stable-group'
$ownerValue = 'loopback-8062-v1'
$primaryName = 'waiting-home-ui-merge-qa-app-1'
$config = Join-Path $env:LOCALAPPDATA 'WaitingForHome/group-key/config.json'
$adapter = Join-Path $PSScriptRoot 'wfh_stable_adapter.py'

function DockerCall([string[]]$Arguments) {
    $result = & docker @Arguments
    if ($LASTEXITCODE -ne 0) { throw ('Docker failed during ' + $Arguments[0]) }
    $result
}
function Get-NamedContainer([string]$Name) {
    $names = @(DockerCall @('ps','-a','--filter',("name=^/" + [regex]::Escape($Name) + '$'),'--format','{{.Names}}'))
    if ($names -notcontains $Name) { return $null }
    (DockerCall @('inspect',$Name) | ConvertFrom-Json)[0]
}
function Assert-Owned($Container) {
    $bindings = @($Container.HostConfig.PortBindings.'8047/tcp')
    if ($Container.Config.Labels.$ownerKey -ne $ownerValue -or $bindings.Count -ne 1 -or
        $bindings[0].HostIp -ne '127.0.0.1' -or $bindings[0].HostPort -ne '8062') {
        throw 'Existing container is not the dedicated loopback group gateway.'
    }
}
function Confirm-Gate {
    for ($attempt=0; $attempt -lt 16; $attempt++) {
        $argsCommon = @('--noproxy','*','--connect-timeout','1','--max-time','2','-s','-o','NUL','-w','%{http_code}')
        $login = & curl.exe @argsCommon -H ("Host: " + $publicName) 'http://127.0.0.1:8062/group/login'
        if ($LASTEXITCODE -eq 0 -and $login -eq '200') {
            $private = & curl.exe @argsCommon -H ("Host: " + $publicName) 'http://127.0.0.1:8062/api/health'
            $unknown = & curl.exe @argsCommon -H 'Host: rejected.invalid' 'http://127.0.0.1:8062/group/login'
            if ($private -ne '401' -or $unknown -ne '400') { throw 'Gateway host or session check failed.' }
            $ready = DockerCall @('exec',$gateName,'python','-c',"from backend.server import catalogue; assert catalogue.release()['catalogue_as_of']; print('ready')")
            if ($ready -ne 'ready') { throw 'Catalogue unavailable in the group gateway.' }
            return
        }
        Start-Sleep -Milliseconds 550
    }
    throw 'Gateway did not become ready on 127.0.0.1:8062.'
}
$mutex = [System.Threading.Mutex]::new($false, 'Local\WaitingForHomeStableGate8062')
$locked = $false
$oldEnv = @{}
try {
    try { $locked = $mutex.WaitOne([TimeSpan]::FromSeconds(30)) }
    catch [System.Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Another group gateway setup is running.' }
    $primary = Get-NamedContainer $primaryName
    if (!$primary -or !$primary.State.Running -or $primary.Config.Labels.'com.docker.compose.project' -ne 'waiting-home-ui-merge-qa') {
        throw 'Expected the running local Waiting for Home app.'
    }
    $mount = @($primary.Mounts | Where-Object { $_.Destination -eq '/app/archive' -and $_.Type -eq 'bind' -and !$_.RW })
    $networks = @($primary.NetworkSettings.Networks.PSObject.Properties.Name)
    if ($mount.Count -ne 1 -or $networks.Count -ne 1) { throw 'Ambiguous archive or database network.' }
    if (!(Test-Path -LiteralPath $config -PathType Leaf) -or !(Test-Path -LiteralPath $adapter -PathType Leaf)) {
        throw 'The group access settings or gateway adapter are missing.'
    }
    $archive = $mount[0].Source
    $network = $networks[0]
    $adapterDigest = (Get-FileHash -LiteralPath $adapter -Algorithm SHA256).Hash
    $configVersion = (Get-Item -LiteralPath $config).LastWriteTimeUtc.Ticks.ToString()
    $prior = Get-NamedContainer $priorName
    $current = Get-NamedContainer $gateName
    if ($prior) {
        Assert-Owned $prior
        if (!$current) {
            DockerCall @('rename',$prior.Id,$gateName) | Out-Null
            $current = Get-NamedContainer $gateName
            $prior = $null
        }
    }
    if ($current) {
        Assert-Owned $current
        $archiveNow = @($current.Mounts | Where-Object { $_.Destination -eq '/app/archive' -and !$_.RW })
        $sameSetup = ($current.Image -eq $primary.Image -and
            $current.Config.Labels.'org.waiting-for-home.group-origin' -eq $Origin -and
            $current.Config.Labels.'org.waiting-for-home.adapter-sha' -eq $adapterDigest -and
            $current.Config.Labels.'org.waiting-for-home.config-version' -eq $configVersion -and
            $archiveNow.Count -eq 1 -and $archiveNow[0].Source -eq $archive -and
            $current.NetworkSettings.Networks.PSObject.Properties.Name -contains $network)
        if ($sameSetup) {
            if (!$current.State.Running) { DockerCall @('start',$current.Id) | Out-Null }
            Confirm-Gate
            if ($prior) { DockerCall @('rm',$prior.Id) | Out-Null }
            Write-Output $Origin
            return
        }
        if ($prior) { throw 'A previous replacement is pending; preserving both existing gateways.' }
    }
    $pass = @('ADOPTION_MONGO_URI','ADOPTION_GOOGLE_MAPS_BROWSER_KEY','VITE_GOOGLE_MAPS_API_KEY','ADOPTION_DB_NAME','ADOPTION_ACCOUNT_DB')
    $run = @('run','-d','--name',$gateName,'--restart','unless-stopped','--label',($ownerKey+'='+$ownerValue),
        '--label',('org.waiting-for-home.group-origin='+$Origin),'--label',('org.waiting-for-home.adapter-sha='+$adapterDigest),
        '--label',('org.waiting-for-home.config-version='+$configVersion),'--network',$network,'-p','127.0.0.1:8062:8047',
        '-e',('ADOPTION_TEST_ORIGIN='+$Origin),'-e','GROUP_ACCESS_CONFIG=/run/group-access.json',
        '--mount',("type=bind,source=$archive,target=/app/archive,readonly"),
        '--mount',("type=bind,source=$config,target=/run/group-access.json,readonly"),
        '--mount',("type=bind,source=$adapter,target=/app/wfh_stable_adapter.py,readonly"))
    foreach ($varName in $pass) {
        $pair = @($primary.Config.Env | Where-Object { $_.StartsWith($varName+'=') } | Select-Object -First 1)
        if ($pair.Count) {
            $oldEnv[$varName] = [Environment]::GetEnvironmentVariable($varName,'Process')
            [Environment]::SetEnvironmentVariable($varName,$pair[0].Substring($varName.Length+1),'Process')
            $run += @('-e',$varName)
        }
    }
    $run += @($primary.Image,'python','-m','uvicorn','wfh_stable_adapter:app','--host','0.0.0.0','--port','8047','--no-proxy-headers','--no-access-log')
    if ($current) { DockerCall @('rename',$current.Id,$priorName) | Out-Null }
    try {
        if ($current -and $current.State.Running) { DockerCall @('stop',$current.Id) | Out-Null }
        DockerCall $run | Out-Null
        Confirm-Gate
    } catch {
        $problem = $_
        $failed = Get-NamedContainer $gateName
        if ($failed) {
            Assert-Owned $failed
            if ($failed.State.Running) { DockerCall @('stop',$failed.Id) | Out-Null }
            DockerCall @('rm',$failed.Id) | Out-Null
        }
        if ($current) {
            DockerCall @('rename',$current.Id,$gateName) | Out-Null
            if ($current.State.Running) { DockerCall @('start',$current.Id) | Out-Null }
        }
        throw $problem
    }
    if ($current) { DockerCall @('rm',$current.Id) | Out-Null }
    Write-Output $Origin
} finally {
    foreach ($entry in $oldEnv.GetEnumerator()) { [Environment]::SetEnvironmentVariable($entry.Key,$entry.Value,'Process') }
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
