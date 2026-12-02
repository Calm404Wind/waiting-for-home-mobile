[CmdletBinding(DefaultParameterSetName='Run')]
param(
    [Parameter(Mandatory,ParameterSetName='Run')]
    [ValidateScript({ $_ -cmatch '^[a-z2-7]{26}\.srv\.us$' })][string]$PublicHost,
    [Parameter(ParameterSetName='Run')][string]$KeyFile,
    [Parameter(ParameterSetName='Run')][string]$KnownHostsFile,
    [Parameter(Mandatory,ParameterSetName='Stop')][switch]$Stop
)
$ErrorActionPreference = 'Stop'
$userSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$stopName = "Global\WaitingForHomeStableRelay.Stop.$userSid"
if ($Stop) {
    try { $control = [Threading.EventWaitHandle]::OpenExisting($stopName) }
    catch [Threading.WaitHandleCannotBeOpenedException] { Write-Output 'Relay is stopped.'; return }
    try { [void]$control.Set(); Write-Output 'Stop signal sent.' } finally { $control.Dispose() }
    return
}

$origin = 'https://' + $PublicHost
$gateName = 'waiting-home-stable-group'
if (!$KeyFile) { $KeyFile=Join-Path $PSScriptRoot 'srv-us-ed25519' }
if (!$KnownHostsFile) { $KnownHostsFile=Join-Path $PSScriptRoot 'srv-us-known_hosts' }
$key = (Get-Item -LiteralPath $KeyFile).FullName
$pin = (Get-Item -LiteralPath $KnownHostsFile).FullName
$ssh = (Get-Command ssh.exe -CommandType Application).Source
$log = Join-Path $PSScriptRoot 'relay.log'
$state = Join-Path $PSScriptRoot 'relay-status.json'

# A Windows job releases SSH if the supervisor itself is killed (including on logout).
if (-not ('WaitingHome.RelayJob' -as [type])) {
Add-Type -TypeDefinition @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
namespace WaitingHome {
    public static class RelayJob {
        [StructLayout(LayoutKind.Sequential)]
        struct BasicLimits {
            public long ProcessTime, JobTime;
            public uint Flags;
            public UIntPtr MinWorking, MaxWorking;
            public uint ActiveCount;
            public UIntPtr Affinity;
            public uint Priority, Scheduling;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct ExtendedLimits {
            public BasicLimits Basic;
            public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
            public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
        }
        [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
        static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);
        [DllImport("kernel32", SetLastError=true)]
        static extern bool SetInformationJobObject(SafeFileHandle job, int kind, ref ExtendedLimits limits, int length);
        [DllImport("kernel32", SetLastError=true)]
        static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);
        public static SafeFileHandle Create() {
            var h = CreateJobObject(IntPtr.Zero, null);
            if (h.IsInvalid) throw new Win32Exception();
            var limits = new ExtendedLimits(); limits.Basic.Flags = 0x2000;
            if (!SetInformationJobObject(h,9,ref limits,Marshal.SizeOf(typeof(ExtendedLimits)))) {
                var error = new Win32Exception(); h.Dispose(); throw error;
            }
            return h;
        }
        public static void Attach(SafeFileHandle job, IntPtr process) {
            if (!AssignProcessToJobObject(job,process)) throw new Win32Exception();
        }
    }
}
"@
}

function Log-Event([string]$Message) {
    if ([IO.File]::Exists($log) -and (Get-Item -LiteralPath $log).Length -gt 131072) {
        Move-Item -LiteralPath $log -Destination ($log + '.1') -Force
    }
    [IO.File]::AppendAllText($log, ([DateTimeOffset]::UtcNow.ToString('o')+' '+$Message+[Environment]::NewLine))
}
function Publish-State([string]$Phase, $ChildProcess=$null) {
    $info = [ordered]@{status=$Phase; supervisorPid=$PID; sshPid=$null; sshStartUtc=$null; origin=$origin; timeUtc=[DateTimeOffset]::UtcNow.ToString('o')}
    if ($null -ne $ChildProcess -and !$ChildProcess.HasExited) {
        $info.sshPid=$ChildProcess.Id
        $info.sshStartUtc=$ChildProcess.StartTime.ToUniversalTime().ToString('o')
    }
    [IO.File]::WriteAllText(($state+'.new'), ($info|ConvertTo-Json -Compress))
    Move-Item -LiteralPath ($state+'.new') -Destination $state -Force
}
function Confirm-Gateway {
    $ids = @(& docker.exe ps --filter "name=^/$gateName$" --filter 'label=org.waiting-for-home.stable-group=loopback-8062-v1' --filter ("label=org.waiting-for-home.group-origin="+$origin) --format '{{.Names}}' 2>$null)
    if ($LASTEXITCODE -ne 0 -or $ids.Count -ne 1 -or $ids[0] -ne $gateName) { return $false }
    $bindings = @(& docker.exe port $gateName 8047/tcp 2>$null)
    if ($LASTEXITCODE -ne 0 -or $bindings.Count -ne 1 -or $bindings[0] -ne '127.0.0.1:8062') { return $false }
    $argsBase = @('--noproxy','*','--max-time','3','--connect-timeout','1','-s','-o','NUL','-w','%{http_code}')
    $auth = & curl.exe @argsBase -H ("Host: "+$PublicHost) 'http://127.0.0.1:8062/api/health'
    if ($LASTEXITCODE -ne 0 -or $auth -ne '401') { return $false }
    $login = & curl.exe @argsBase -H ("Host: "+$PublicHost) 'http://127.0.0.1:8062/group/login'
    return ($LASTEXITCODE -eq 0 -and $login -eq '200')
}
# Quoting follows CommandLineToArgvW; options with nested quotes retain them for ssh_config.
function Quote-Native([string]$Value) {
    if ($Value -notmatch '[\s"]') { return $Value }
    '"' + ([regex]::Replace(([regex]::Replace($Value, '(\\*)"', '$1$1\"')), '(\\+)$', '$1$1')) + '"'
}
function Open-Relay($Job) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $ssh
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $knownOption = 'UserKnownHostsFile="'+$pin.Replace('\','/')+'"'
    $parts = @('-F','NUL','-T','-a','-i',$key,'-o','IdentitiesOnly=yes','-o','BatchMode=yes','-o','HostKeyAlgorithms=ssh-ed25519',
        '-o','StrictHostKeyChecking=yes','-o',$knownOption,'-o','GlobalKnownHostsFile=NUL','-o','ExitOnForwardFailure=yes',
        '-o','ConnectTimeout=12','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=3','-R','1:127.0.0.1:8062','nomatch@srv.us')
    $start.Arguments = ($parts|ForEach-Object { Quote-Native $_ }) -join ' '
    $child = [Diagnostics.Process]::Start($start)
    try { [WaitingHome.RelayJob]::Attach($Job,$child.Handle); return $child }
    catch { if (!$child.HasExited) { $child.Kill() }; $child.Dispose(); throw }
}

# Only the owner of this exclusive file handle may start a worker or update its status.
try { $lock = [IO.File]::Open((Join-Path $PSScriptRoot 'relay.lock'), 'OpenOrCreate','ReadWrite','None') }
catch [IO.IOException] { throw 'A relay supervisor is already active.' }
$control=$null; $job=$null; $child=$null
try {
    $control=[Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::ManualReset,$stopName)
    $job=[WaitingHome.RelayJob]::Create()
    $delay=2
    Log-Event 'Supervisor started.'
    while (!$control.WaitOne(0)) {
        $ready=$false
        try {
            if (!(Confirm-Gateway)) {
                Publish-State 'waiting_for_protected_gateway'
            } else {
                $child=Open-Relay $job
                Publish-State 'connecting' $child
                $reads=@($child.StandardOutput.ReadLineAsync(),$child.StandardError.ReadLineAsync())
                $readers=@($child.StandardOutput,$child.StandardError)
                $startUtc=[DateTime]::UtcNow
                $checkAt=$startUtc.AddSeconds(20)
                while (!$control.WaitOne(250) -and !$child.HasExited) {
                    for ($stream=0;$stream -lt 2;$stream++) {
                        while ($null -ne $reads[$stream] -and $reads[$stream].IsCompleted) {
                            $line=$reads[$stream].GetAwaiter().GetResult()
                            if ($null -eq $line) { $reads[$stream]=$null; break }
                            if ($line -match 'https://([a-z2-7]{26}\.srv\.us)(?:/|[ ,]|$)') {
                                if ($Matches[1] -cne $PublicHost) { throw 'Relay returned an unexpected hostname.' }
                                if (!$ready) { $ready=$true; $delay=2; Publish-State 'connected' $child; Log-Event ('Connected '+$origin) }
                            }
                            $reads[$stream]=$readers[$stream].ReadLineAsync()
                        }
                    }
                    $now=[DateTime]::UtcNow
                    if (!$ready -and $now -gt $startUtc.AddSeconds(35)) { throw 'Relay hostname confirmation timed out.' }
                    if ($now -ge $checkAt) {
                        if (!(Confirm-Gateway)) { throw 'Protected gateway is no longer ready.' }
                        $checkAt=$now.AddSeconds(20)
                    }
                }
            }
        } catch { Log-Event ('Connection attempt ended: '+$_.Exception.Message) }
        finally {
            if ($null -ne $child) {
                try { if (!$child.HasExited) { $child.Kill() }; [void]$child.WaitForExit(3000) } finally { $child.Dispose(); $child=$null }
                Publish-State 'disconnected'; Log-Event 'Relay disconnected.'
            }
        }
        if ($control.WaitOne($delay*1000)) { break }
        $delay=[Math]::Min(30, $delay*2)
    }
} finally {
    if ($null -ne $job) { $job.Dispose() }
    if ($null -ne $control) { $control.Dispose() }
    try { Publish-State 'stopped'; Log-Event 'Supervisor stopped.' } finally { $lock.Dispose() }
}
