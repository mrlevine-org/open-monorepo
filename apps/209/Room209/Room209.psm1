# 209: lab logins driven by Canvas rosters. This file only reads; nothing here changes Canvas or the server.
Set-StrictMode -Version Latest

function Import-209Config {
    param([string]$Path = (Join-Path $env:USERPROFILE 'Secrets\209.config.psd1'))
    if (-not (Test-Path $Path)) { throw "No settings file at $Path. Copy config\209.config.example.psd1 there and fill it in." }
    $config = Import-PowerShellDataFile $Path
    foreach ($key in 'CanvasEnvFile', 'ComputerName', 'StudentsOU', 'ReportFolder') {
        if (-not $config.ContainsKey($key) -or -not $config[$key]) { throw "Settings file is missing $key." }
    }
    $config
}

# Reads KEY=value lines. Returns a hashtable; callers must never print it (it holds the Canvas token).
function Read-EnvFile {
    param([Parameter(Mandatory)][string]$Path)
    $values = @{}
    foreach ($line in Get-Content $Path) {
        if ($line -match '^\s*([^#=\s]+)\s*=\s*(.*?)\s*$') { $values[$Matches[1]] = $Matches[2].Trim('"', "'") }
    }
    $values
}

function Get-CanvasRoster {
    param([Parameter(Mandatory)][hashtable]$Config)
    $canvas = Read-EnvFile $Config.CanvasEnvFile
    if (-not $canvas.CANVAS_BASE_URL -or -not $canvas.CANVAS_TOKEN) { throw 'The Canvas env file needs CANVAS_BASE_URL and CANVAS_TOKEN.' }
    $base = $canvas.CANVAS_BASE_URL.TrimEnd('/')
    $headers = @{ Authorization = "Bearer $($canvas.CANVAS_TOKEN)" }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

    function Get-AllPages([string]$Url) {
        $items = @()
        while ($Url) {
            $response = Invoke-WebRequest -Uri $Url -Headers $headers -UseBasicParsing
            $items += @($response.Content | ConvertFrom-Json)
            $Url = $null
            if ($response.Headers.Link -match '<([^>]+)>;\s*rel="next"') { $Url = $Matches[1] }
        }
        $items
    }

    $courses = Get-AllPages "$base/api/v1/courses?enrollment_type=teacher&enrollment_state=active&state[]=available&per_page=100"
    foreach ($course in $courses) {
        $sections = @{}
        foreach ($section in (Get-AllPages "$base/api/v1/courses/$($course.id)/sections?per_page=100")) { $sections[[string]$section.id] = $section.name }
        foreach ($enrollment in (Get-AllPages "$base/api/v1/courses/$($course.id)/enrollments?type[]=StudentEnrollment&state[]=active&per_page=100")) {
            [pscustomobject]@{
                Course   = $course.name
                Section  = $sections[[string]$enrollment.course_section_id]
                Name     = $enrollment.user.name
                SortName = $enrollment.user.sortable_name
                LoginId  = $enrollment.user.login_id
                CanvasId = $enrollment.user.id
            }
        }
    }
}

function Get-LabAccounts {
    param([Parameter(Mandatory)][hashtable]$Config)
    Invoke-Command -ComputerName $Config.ComputerName -ArgumentList $Config.StudentsOU -ScriptBlock {
        param($ou)
        Get-ADUser -Filter * -SearchBase $ou -Properties DisplayName, Enabled, LockedOut, LastLogonDate, whenCreated |
            Select-Object SamAccountName, DisplayName, Enabled, LockedOut, LastLogonDate, whenCreated
    } | Select-Object SamAccountName, DisplayName, Enabled, LockedOut, LastLogonDate, whenCreated
}

function ConvertTo-MatchKey([string]$Text) { ($Text -replace '[^A-Za-z0-9]', '').ToLower() }

# One row per student (by Canvas ID), with every period they are in.
function Join-Students {
    param([Parameter(Mandatory)][object[]]$Roster)
    foreach ($group in ($Roster | Group-Object CanvasId)) {
        $first = $group.Group[0]
        $parts = $first.SortName -split ',\s*', 2
        $last = $parts[0]
        $given = if ($parts.Count -gt 1) { $parts[1] } else { '' }
        $initial = if ($given.Length -gt 0) { $given.Substring(0, 1) } else { '' }
        $periods = $group.Group | ForEach-Object { (($_.Section -split ' - ')[-1]) + ' ' + (($_.Course -split ' - ')[0]) } | Sort-Object -Unique
        [pscustomobject]@{
            CanvasId = $first.CanvasId
            Name     = $first.Name
            LoginId  = $first.LoginId
            Legacy   = $initial + ($last -replace '\s', '')
            Periods  = $periods -join '; '
        }
    }
}

# Matches a student to a lab account: Canvas login_id, then display name, then first initial + last name (older accounts).
function Find-LabAccount {
    param([Parameter(Mandatory)]$Student, [Parameter(Mandatory)][hashtable]$ByUsername, [Parameter(Mandatory)][hashtable]$ByDisplayName)
    $hit = $ByUsername[(ConvertTo-MatchKey $Student.LoginId)]
    if ($hit) { return @($hit) }
    $hit = $ByDisplayName[(ConvertTo-MatchKey $Student.Name)]
    if ($hit) { return @($hit) }
    $hit = $ByUsername[(ConvertTo-MatchKey $Student.Legacy)]
    if ($hit) { return @($hit) }
    @()
}

function New-StatusReport {
    param(
        [Parameter(Mandatory)][object[]]$Students,
        [Parameter(Mandatory)][object[]]$Accounts,
        [datetime]$Now = (Get-Date),
        [int]$StaleDays = 30
    )
    $byUsername = @{}; $byDisplayName = @{}
    foreach ($account in $Accounts) {
        $byUsername[(ConvertTo-MatchKey $account.SamAccountName)] = $account
        $key = ConvertTo-MatchKey $account.DisplayName
        if ($key) { $byDisplayName[$key] = $account }
    }

    $missing = @(); $lockedOut = @(); $notSignedIn = @(); $turnedOff = @(); $matchedNames = @{}
    foreach ($student in $Students) {
        $hits = @(Find-LabAccount $student $byUsername $byDisplayName)
        if ($hits.Count -eq 0) {
            $missing += [pscustomobject]@{ Student = $student.Name; Periods = $student.Periods; Username = $student.LoginId }
            continue
        }
        $account = $hits[0]
        $matchedNames[$account.SamAccountName] = $true
        $last = $account.LastLogonDate
        $days = if ($last) { [int]($Now - $last).TotalDays } else { $null }
        $row = [pscustomobject]@{ Student = $student.Name; Periods = $student.Periods; Account = $account.SamAccountName; LastSignIn = $last; DaysSince = $days }
        if (-not $account.Enabled) { $turnedOff += $row; continue }
        if ($account.LockedOut) { $lockedOut += $row }
        if (-not $last -or $days -ge $StaleDays) { $notSignedIn += $row }
    }

    [pscustomobject]@{
        StudentCount      = @($Students).Count
        Missing           = $missing
        LockedOut         = $lockedOut
        NotSignedIn       = $notSignedIn
        TurnedOff         = $turnedOff
        UnmatchedAccounts = @($Accounts | Where-Object { -not $matchedNames[$_.SamAccountName] }).Count
        StaleDays         = $StaleDays
    }
}

function Show-LabStatus {
    <#
    .SYNOPSIS
    Who is missing an account, locked out, or hasn't signed in lately. Read-only.
    .NOTES
    LastLogonDate comes from Active Directory and can lag by up to about 14 days.
    #>
    param(
        [int]$StaleDays = 30,
        [string]$Period,
        [switch]$Detail,
        [string]$ConfigPath
    )
    $config = if ($ConfigPath) { Import-209Config $ConfigPath } else { Import-209Config }
    $students = @(Join-Students (Get-CanvasRoster $config))
    if ($Period) { $students = @($students | Where-Object { $_.Periods -like "*$Period*" }) }
    $report = New-StatusReport -Students $students -Accounts @(Get-LabAccounts $config) -StaleDays $StaleDays

    $folder = Join-Path $config.ReportFolder (Get-Date -Format 'yyyy-MM-dd')
    New-Item -ItemType Directory -Force $folder | Out-Null
    $files = [ordered]@{ 'missing' = $report.Missing; 'locked-out' = $report.LockedOut; 'not-signed-in' = $report.NotSignedIn; 'turned-off' = $report.TurnedOff }
    foreach ($name in $files.Keys) { @($files[$name]) | Export-Csv (Join-Path $folder "$name.csv") -NoTypeInformation -Encoding UTF8 }

    $scope = if ($Period) { " (periods matching '$Period')" } else { '' }
    Write-Host "Students on your rosters: $($report.StudentCount)$scope"
    Write-Host "  Missing an account:            $(@($report.Missing).Count)"
    Write-Host "  Locked out:                    $(@($report.LockedOut).Count)"
    Write-Host "  Not signed in for $($report.StaleDays)+ days:    $(@($report.NotSignedIn).Count)  (AD can lag ~14 days)"
    Write-Host "  Account turned off:            $(@($report.TurnedOff).Count)"
    Write-Host "  Accounts on no current roster: $($report.UnmatchedAccounts)"
    Write-Host "Saved to $folder (student names; keep it out of git)."
    if ($Detail) {
        foreach ($name in 'LockedOut', 'Missing', 'NotSignedIn', 'TurnedOff') {
            if (@($report.$name).Count) { Write-Host "`n$name"; ($report.$name | Format-Table -AutoSize | Out-String) | Write-Host }
        }
    }
    $report
}

function Test-TcpPort([string]$Computer, [int]$Port, [int]$TimeoutMs = 800) {
    $client = New-Object Net.Sockets.TcpClient
    try {
        $pending = $client.BeginConnect($Computer, $Port, $null, $null)
        $pending.AsyncWaitHandle.WaitOne($TimeoutMs) -and $client.Connected
    } catch { $false } finally { $client.Close() }
}

# Turns what was found on one lab PC into a plain-English answer.
function Get-AccessVerdict {
    param([bool]$Rpc, [bool]$WinRM, [bool]$Smb, [bool]$CanRun)
    if ($WinRM -and $CanRun) { return 'Can run commands' }
    if ($WinRM) { return 'Remoting is open but your account was refused' }
    if ($Rpc -or $Smb) { return 'On, but remote management is blocked or your account is refused' }
    'Off, or its firewall blocks everything'
}

function Test-LabPcAccess {
    <#
    .SYNOPSIS
    Read-only check of whether your account can run commands on the lab PCs (needed for pop-up messages and the testing account).
    #>
    param([string[]]$ComputerName, [string]$ConfigPath)
    $config = if ($ConfigPath) { Import-209Config $ConfigPath } else { Import-209Config }
    if (-not $ComputerName) {
        $ComputerName = @(Invoke-Command -ComputerName $config.ComputerName -ScriptBlock {
            Get-ADComputer -Filter "Name -like 'PCLAB*'" | Where-Object { $_.Name -ne $env:COMPUTERNAME } | Select-Object -ExpandProperty Name
        } | Sort-Object)
    }
    foreach ($pc in $ComputerName) {
        $rpc = Test-TcpPort $pc 135
        $winrm = Test-TcpPort $pc 5985
        $smb = Test-TcpPort $pc 445
        $canRun = $false
        if ($winrm) { try { $canRun = [bool](Invoke-Command -ComputerName $pc -ScriptBlock { $true } -ErrorAction Stop) } catch { $canRun = $false } }
        [pscustomobject]@{ PC = $pc; Rpc135 = $rpc; WinRM5985 = $winrm; Smb445 = $smb; CanRun = $canRun; Verdict = Get-AccessVerdict -Rpc $rpc -WinRM $winrm -Smb $smb -CanRun $canRun }
    }
}

Export-ModuleMember -Function Import-209Config, Get-CanvasRoster, Get-LabAccounts, Join-Students, New-StatusReport, Show-LabStatus, Test-LabPcAccess, Get-AccessVerdict
