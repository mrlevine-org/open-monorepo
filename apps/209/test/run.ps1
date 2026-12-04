# Tests for the Room209 module. Made-up students only: never put a real student's name or ID here.
# Plain PowerShell (no Pester) so it runs the same on Windows PowerShell 5.1 and PowerShell 7.
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot '..\Room209\Room209.psd1') -Force

$script:failures = 0
function Test-Case([string]$Name, [scriptblock]$Body) {
    try { & $Body; Write-Host "ok   $Name" }
    catch { $script:failures++; Write-Host "FAIL $Name`n     $($_.Exception.Message)" }
}
function Assert-Equal($Actual, $Expected) {
    if ("$Actual" -ne "$Expected") { throw "expected '$Expected', got '$Actual'" }
}

$now = [datetime]'2026-12-04T12:00:00'
function New-Row($Course, $Section, $Name, $SortName, $LoginId, $CanvasId) {
    [pscustomobject]@{ Course = $Course; Section = $Section; Name = $Name; SortName = $SortName; LoginId = $LoginId; CanvasId = $CanvasId }
}
function New-Account($Sam, $Display, $Enabled = $true, $Locked = $false, $Last = $null) {
    [pscustomobject]@{ SamAccountName = $Sam; DisplayName = $Display; Enabled = $Enabled; LockedOut = $Locked; LastLogonDate = $Last; whenCreated = $now }
}

$roster = @(
    (New-Row 'AP CSP - Mr. Levine' 'Mr. Levine - 1' 'Ada Example' 'Example, Ada' 'aexample1' 1),
    (New-Row 'AI in the World' 'Mr. Levine - 3' 'Ada Example' 'Example, Ada' 'aexample1' 1),
    (New-Row 'AP CSP - Mr. Levine' 'Mr. Levine - 1' 'Ben Sample' 'Sample, Ben' 'bsample2' 2),
    (New-Row 'AP CSP - Mr. Levine' 'Mr. Levine - 1' 'Cy Placeholder' 'Placeholder, Cy' 'cplaceholder3' 3),
    (New-Row 'AP CSP - Mr. Levine' 'Mr. Levine - 1' 'Di Testerson' 'Testerson, Di' 'dtesterson4' 4),
    (New-Row 'AP CSP - Mr. Levine' 'Mr. Levine - 1' 'Eve Nobody' 'Nobody, Eve' 'enobody5' 5)
)
$students = @(Join-Students $roster)

Test-Case 'Join-Students makes one row per student and joins their periods' {
    Assert-Equal $students.Count 5
    $ada = $students | Where-Object CanvasId -eq 1
    Assert-Equal $ada.Periods '1 AP CSP; 3 AI in the World'
}

$accounts = @(
    (New-Account 'aexample1' 'Ada Example' $true $false ([datetime]'2026-12-01')),
    (New-Account 'BSample' 'Ben Sample' $true $true ([datetime]'2026-11-20')),
    (New-Account 'cplaceholder3' 'Cy Placeholder' $true $false ([datetime]'2026-09-01')),
    (New-Account 'dtesterson4' 'Di Testerson' $false $false ([datetime]'2026-10-01')),
    (New-Account 'zold9' 'Old Account' $true $false ([datetime]'2025-01-01'))
)
$report = New-StatusReport -Students $students -Accounts $accounts -Now $now -StaleDays 30

Test-Case 'a student with no account is missing' {
    Assert-Equal @($report.Missing).Count 1
    Assert-Equal $report.Missing[0].Student 'Eve Nobody'
    Assert-Equal $report.Missing[0].Username 'enobody5'
}
Test-Case 'an older account matches by its full display name, and a locked one is reported' {
    Assert-Equal @($report.LockedOut).Count 1
    Assert-Equal $report.LockedOut[0].Account 'BSample'
}
Test-Case 'not signed in for the cutoff or more days' {
    Assert-Equal @($report.NotSignedIn).Count 1
    Assert-Equal $report.NotSignedIn[0].Account 'cplaceholder3'
    Assert-Equal $report.NotSignedIn[0].DaysSince 94
}
Test-Case 'a student whose account is already off is listed once, as turned off' {
    Assert-Equal @($report.TurnedOff).Count 1
    Assert-Equal $report.TurnedOff[0].Account 'dtesterson4'
}
Test-Case 'accounts on no roster are counted' {
    Assert-Equal $report.UnmatchedAccounts 1
}
Test-Case 'an account that never signed in counts as not signed in' {
    $never = @(New-Account 'aexample1' 'Ada Example')
    $r = New-StatusReport -Students @($students | Where-Object CanvasId -eq 1) -Accounts $never -Now $now
    Assert-Equal @($r.NotSignedIn).Count 1
}
Test-Case "a sibling's old account with the same initial and last name is not a match (#256)" {
    $fay = @(Join-Students @(New-Row 'AP CSP - Mr. Levine' 'Mr. Levine - 1' 'Fay Sibling' 'Sibling, Fay' 'fsibling6' 6))
    $r = New-StatusReport -Students $fay -Accounts @(New-Account 'FSibling' 'Finn Sibling' $true $false ([datetime]'2026-05-01')) -Now $now
    Assert-Equal @($r.Missing).Count 1
    Assert-Equal $r.UnmatchedAccounts 1
}
Test-Case 'a shorter cutoff catches more students' {
    $r = New-StatusReport -Students $students -Accounts $accounts -Now $now -StaleDays 10
    Assert-Equal @($r.NotSignedIn).Count 2
}

Test-Case 'access verdicts say what is wrong in plain English' {
    Assert-Equal (Get-AccessVerdict -Rpc $false -WinRM $false -Smb $false -CanRun $false) 'Off, or its firewall blocks everything'
    Assert-Equal (Get-AccessVerdict -Rpc $true -WinRM $false -Smb $false -CanRun $false) 'On, but remote management is blocked or your account is refused'
    Assert-Equal (Get-AccessVerdict -Rpc $true -WinRM $true -Smb $true -CanRun $false) 'Remoting is open but your account was refused'
    Assert-Equal (Get-AccessVerdict -Rpc $true -WinRM $true -Smb $true -CanRun $true) 'Can run commands'
}

if ($script:failures) { Write-Host "`n$($script:failures) failed"; exit 1 }
Write-Host "`nall passed"
