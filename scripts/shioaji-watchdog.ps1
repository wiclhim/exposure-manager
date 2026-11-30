param([Parameter(Mandatory)][string]$ProfileDirectory, [DateTimeOffset]$Now = [DateTimeOffset]::UtcNow)

$ErrorActionPreference = 'Stop'
$taipei = $Now.ToOffset([TimeSpan]::FromHours(8))
$marketOpen = $taipei.DayOfWeek -notin 'Saturday','Sunday' -and
    $taipei.TimeOfDay -ge [TimeSpan]'09:03' -and $taipei.TimeOfDay -lt [TimeSpan]'13:30'

$taskName = 'Exposure Manager - Shioaji Quotes'
$task = Get-ScheduledTask -TaskName $taskName
if ($task.State -eq 'Disabled') { return }
$info = Get-ScheduledTaskInfo -InputObject $task
if ($info.LastRunTime -gt $taipei.LocalDateTime.AddMinutes(-2)) { return }

$logPath = Join-Path $ProfileDirectory 'watchdog.log'
$logFile = Get-Item -LiteralPath $logPath -ErrorAction SilentlyContinue
if ($logFile -and $logFile.LastWriteTimeUtc -gt $taipei.UtcDateTime.AddMinutes(-15)) { return }

$symbols = @('0050', 'IX0001')
$snapshot = $null
$probeError = ''
try {
    $snapshot = Invoke-RestMethod -Uri 'http://127.0.0.1:8765/quotes?symbols=0050,IX0001' -TimeoutSec 4
} catch {
    $probeError = [string]$_.Exception.Status
    if (!$probeError) { $probeError = $_.Exception.GetType().Name }
}
if (!$snapshot) {
    $probeListener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue
    if ($probeListener) {
        Start-Sleep -Milliseconds 2000
        try {
            $snapshot = Invoke-RestMethod -Uri 'http://127.0.0.1:8765/quotes?symbols=0050,IX0001' -TimeoutSec 4
        } catch {
            $probeError = [string]$_.Exception.Status
            if (!$probeError) { $probeError = $_.Exception.GetType().Name }
        }
    }
}
$cutoff = $taipei.AddMinutes(-3).ToUnixTimeMilliseconds()
$quotes = @($snapshot.quotes | Where-Object { $_.symbol -in $symbols })
$fresh = @($quotes | Where-Object { $_.quoteTime -ge $cutoff } | Sort-Object symbol -Unique)
# A stopped service must recover after hours too. Old trade timestamps are normal
# outside the session and must not cause repeated brokerage logins.
if ($snapshot.state -eq 'connected' -and (!$marketOpen -or $fresh.Count -eq $symbols.Count)) { return }
if ($snapshot.state -eq 'reconnecting' -and $snapshot.brokerDisconnectedAt -gt $taipei.AddMinutes(-2).ToUnixTimeMilliseconds()) { return }

if ($logFile -and $logFile.Length -ge 65536) {
    Move-Item -LiteralPath $logPath -Destination (Join-Path $ProfileDirectory 'watchdog.log.1') -Force
}
$reason = if (!$snapshot) { 'relay unavailable' } elseif ($snapshot.state -eq 'login_error') { 'broker login failed' } elseif ($snapshot.state -ne 'connected') { 'broker not connected' } else { 'benchmarks stale' }
Add-Content -LiteralPath $logPath -Value "$($taipei.ToString('o')) restarting relay ($reason; probe=$probeError; task=$($task.State))" -Encoding UTF8

# Keep the latest benchmark prices available while the new session connects.
$configPath = Join-Path $ProfileDirectory 'tailscale.json'
if ($quotes.Count -and (Test-Path -LiteralPath $configPath -PathType Leaf)) {
    try {
        $config = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $latest = @((@($config.previous_quotes) + $quotes) |
            Where-Object { $_.symbol -in $symbols } |
            Sort-Object quoteTime -Descending | Group-Object symbol |
            ForEach-Object { $_.Group[0] })
        $config | Add-Member -Force -NotePropertyName previous_quotes -NotePropertyValue $latest
        $tempPath = Join-Path $ProfileDirectory 'tailscale.watchdog.tmp'
        [IO.File]::WriteAllText($tempPath, ($config | ConvertTo-Json -Compress -Depth 6), [Text.UTF8Encoding]::new($false))
        [IO.File]::Replace($tempPath, $configPath, [NullString]::Value)
    } catch {
        Add-Content -LiteralPath $logPath -Value "$($taipei.ToString('o')) could not save benchmark cache" -Encoding UTF8
    }
}

if ($task.State -eq 'Running') {
    Stop-ScheduledTask -InputObject $task
    Start-Sleep -Milliseconds 800
}
$listeners = @(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue)
foreach ($processId in @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)) {
    $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$processId"
    if (!$owner) { continue }
    $relayPath = Join-Path $PSScriptRoot 'shioaji-feed.py'
    if ($owner.Name -ne 'python.exe' -or !$owner.CommandLine -or
        $owner.CommandLine.IndexOf($relayPath, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
        throw 'The quote port is held by a different process.'
    }
    try { Stop-Process -Id $owner.ProcessId -ErrorAction Stop }
    catch { if (Get-Process -Id $owner.ProcessId -ErrorAction SilentlyContinue) { throw } }
    Wait-Process -Id $owner.ProcessId -Timeout 4 -ErrorAction SilentlyContinue
}
Start-ScheduledTask -TaskName $taskName
