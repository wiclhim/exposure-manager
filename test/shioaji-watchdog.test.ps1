$ErrorActionPreference = 'Stop'
$watchdog = Join-Path $PSScriptRoot '..\scripts\shioaji-watchdog.ps1'
$global:quoteWatchdogTest = @{}

# Run the real watchdog with fake task, HTTP and process boundaries. No scheduled
# tasks, quotes, profile files or brokerage sessions are changed by these cases.
function Get-ScheduledTask { param($TaskName) [pscustomobject]@{State=$global:quoteWatchdogTest.taskState} }
function Get-ScheduledTaskInfo { param($InputObject) [pscustomobject]@{LastRunTime=$global:quoteWatchdogTest.lastRun} }
function Get-Item { param($LiteralPath,$ErrorAction) $global:quoteWatchdogTest.logFile }
function Invoke-RestMethod { param($Uri,$TimeoutSec)
    $global:quoteWatchdogTest.probes++
    if($global:quoteWatchdogTest.transient -and $global:quoteWatchdogTest.probes -eq 1){throw 'temporary timeout'}
    $global:quoteWatchdogTest.snapshot
}
function Add-Content { param($LiteralPath,$Value,$Encoding) $global:quoteWatchdogTest.messages += $Value }
function Test-Path { param($LiteralPath,$PathType) $false }
function Get-NetTCPConnection { param($LocalAddress,$LocalPort,$State,$ErrorAction) $global:quoteWatchdogTest.listener }
function Get-CimInstance { param($ClassName,$Filter) $global:quoteWatchdogTest.owner }
function Start-ScheduledTask { param($TaskName) $global:quoteWatchdogTest.starts++ }
function Stop-ScheduledTask { param($InputObject) $global:quoteWatchdogTest.stops++ }
function Stop-Process { param($Id) throw 'A test must never stop a process.' }
function Start-Sleep { param($Milliseconds) }

function Run-Case([string]$stamp, [bool]$available=$true, [bool]$fresh=$false, [string]$state='connected') {
    $now=[DateTimeOffset]::Parse($stamp)
    $quoteStamp=$now.AddMinutes($(if($fresh){-1}else{-400})).ToUnixTimeMilliseconds()
    $global:quoteWatchdogTest=@{
        taskState='Ready';lastRun=$now.LocalDateTime.AddHours(-1);logFile=$null
        snapshot=$(if($available){[pscustomobject]@{state=$state;quotes=@([pscustomobject]@{symbol='0050';quoteTime=$quoteStamp},[pscustomobject]@{symbol='IX0001';quoteTime=$quoteStamp})}}else{$null})
        starts=0;stops=0;messages=@();listener=$null;probes=0;transient=$false;owner=[pscustomobject]@{Name='unrelated.exe';CommandLine='unrelated'}
    }
    return $now
}
function Invoke-Case($now) { & $watchdog -ProfileDirectory ([IO.Path]::GetTempPath()) -Now $now }
function Assert-Starts([int]$expected,[string]$message) {
    if($global:quoteWatchdogTest.starts -ne $expected){throw $message}
}

$now=Run-Case '2026-11-30T17:00:00+08:00';Invoke-Case $now
Assert-Starts 0 'After-hours closing quotes must not trigger a restart.'
$now=Run-Case '2026-11-30T17:00:00+08:00';$global:quoteWatchdogTest.transient=$true;$global:quoteWatchdogTest.listener=[pscustomobject]@{OwningProcess=1234};Invoke-Case $now
Assert-Starts 0 'One temporary HTTP timeout must not restart a healthy listening relay.'
if($global:quoteWatchdogTest.probes -ne 2){throw 'Retry the local health request before stopping a listening worker.'}
$now=Run-Case '2026-11-30T17:00:00+08:00' $false;$global:quoteWatchdogTest.listener=[pscustomobject]@{OwningProcess=1234};$global:quoteWatchdogTest.owner=$null;Invoke-Case $now
Assert-Starts 1 'A process exiting between port inspection and identity lookup must not prevent recovery.'
$now=Run-Case '2026-11-30T17:00:00+08:00' $false;Invoke-Case $now
Assert-Starts 1 'A missing service must restart after hours.'
$now=Run-Case '2026-11-29T12:00:00+08:00';Invoke-Case $now
Assert-Starts 0 'Weekend timestamps must not trigger needless logins.'
$now=Run-Case '2026-11-29T12:00:00+08:00' $false;Invoke-Case $now
Assert-Starts 1 'A missing service must also recover on weekends.'
$now=Run-Case '2026-11-30T10:00:00+08:00' $true $true;Invoke-Case $now
Assert-Starts 0 'Fresh market quotes must keep the current session.'
$now=Run-Case '2026-11-30T10:00:00+08:00' $true $true
$global:quoteWatchdogTest.snapshot.quotes[1].quoteTime=$now.AddMinutes(-4).ToUnixTimeMilliseconds();Invoke-Case $now
Assert-Starts 1 'A single stalled benchmark must recover even if the other is fresh.'
$now=Run-Case '2026-11-30T17:00:00+08:00' $true $false 'reconnecting'
$global:quoteWatchdogTest.snapshot|Add-Member -NotePropertyName brokerDisconnectedAt -NotePropertyValue $now.AddSeconds(-30).ToUnixTimeMilliseconds();Invoke-Case $now
Assert-Starts 0 'Allow the broker automatic reconnect two minutes before forcing recovery.'
$now=Run-Case '2026-11-30T10:00:00+08:00';Invoke-Case $now
Assert-Starts 1 'Stale market benchmarks must still trigger recovery.'
$now=Run-Case '2026-11-30T17:00:00+08:00' $true $false 'login_error';Invoke-Case $now
Assert-Starts 1 'A failed login is unhealthy outside market hours too.'
$now=Run-Case '2026-11-30T17:00:00+08:00' $false
$global:quoteWatchdogTest.taskState='Disabled';Invoke-Case $now
Assert-Starts 0 'A deliberately disabled quote task must stay disabled.'
$now=Run-Case '2026-11-30T17:00:00+08:00' $false
$global:quoteWatchdogTest.lastRun=$now.LocalDateTime.AddMinutes(-1);Invoke-Case $now
Assert-Starts 0 'Allow a newly started worker time to log in.'
$now=Run-Case '2026-11-30T17:00:00+08:00' $false
$global:quoteWatchdogTest.logFile=[pscustomobject]@{LastWriteTimeUtc=$now.UtcDateTime.AddMinutes(-1);Length=100};Invoke-Case $now
Assert-Starts 0 'Respect the existing restart cooldown.'
$now=Run-Case '2026-11-30T17:00:00+08:00' $false
$global:quoteWatchdogTest.listener=[pscustomobject]@{OwningProcess=1234}
$caught=$false;try {Invoke-Case $now}catch {$caught=$_.Exception.Message -eq 'The quote port is held by a different process.'}
if(!$caught){throw 'Never stop an unrelated process using the quote port.'}
Assert-Starts 0 'Do not restart over an unrelated process.'
Write-Output 'PASS: after-hours/weekend recovery, trading-session freshness, startup grace, cooldown, disabled tasks and unrelated-process protection'
