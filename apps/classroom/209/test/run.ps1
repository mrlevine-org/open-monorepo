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

# ---- Creating accounts (slice 5) ----
function New-Tagged($Sam, $Display, $CanvasId, $Description, $Groups) {
    $a = New-Account $Sam $Display $true $false ([datetime]'2026-11-01')
    $a | Add-Member Name $Display; $a | Add-Member EmployeeID $CanvasId; $a | Add-Member Description $Description; $a | Add-Member Groups @($Groups)
    $a
}
$p1 = '1 AP CSP'
$g1 = Get-PeriodGroup $p1

Test-Case 'starting passwords are two words and four digits, and differ' {
    $many = @(1..30 | ForEach-Object { New-StartingPassword })
    foreach ($p in $many) { if ($p -cnotmatch '^[A-Z][a-z]+-[A-Z][a-z]+-\d{4}$') { throw "bad shape: $p" } }
    if (@($many | Sort-Object -Unique).Count -lt 29) { throw 'passwords repeat too often' }
}
Test-Case 'period groups have a readable name and a short username' {
    $g = Get-PeriodGroup '10-12(A) Artif. Intelligence in the World Honors'
    Assert-Equal $g.Name '209 10-12(A) Artif. Intelligence in the World Honors'
    Assert-Equal $g.Sam '209 10-12(A) AIITWH'
    Assert-Equal (Get-PeriodGroup '4-6(A) AP Computer Science Principles').Sam '209 4-6(A) APCSP'
    if ((Get-PeriodGroup '1-3(A) Some Very Long Course Name That Goes On And On').Sam.Length -gt 20) { throw 'group username over 20 characters' }
}
Test-Case 'a new student gets an account named by login_id, tagged with periods and Canvas ID' {
    $plan = New-AccountPlan -Students $students -Accounts @() -Domain 'lab.example'
    $eve = $plan.Create | Where-Object DisplayName -eq 'Eve Nobody'
    Assert-Equal $eve.Username 'enobody5'
    Assert-Equal $eve.Upn 'enobody5@lab.example'
    Assert-Equal $eve.CanvasId '5'
    Assert-Equal $eve.GivenName 'Eve'
    Assert-Equal $eve.Surname 'Nobody'
    Assert-Equal $eve.Description '209: 1 AP CSP'
    Assert-Equal ($eve.GroupSams -join ',') $g1.Sam
    $ada = $plan.Create | Where-Object DisplayName -eq 'Ada Example'
    Assert-Equal $ada.GroupSams.Count 2
    Assert-Equal @($plan.NewGroups).Count 2
}
Test-Case 'an existing account is tagged, never recreated, and its username stays' {
    $plan = New-AccountPlan -Students $students -Accounts $accounts -Domain 'lab.example'
    Assert-Equal (@($plan.Create | Where-Object DisplayName -eq 'Ben Sample').Count) 0
    $ben = $plan.Link | Where-Object Student -eq 'Ben Sample'
    Assert-Equal $ben.Account 'BSample'
    Assert-Equal $ben.Changes 'Canvas ID, description, groups'
}
Test-Case 'a fully tagged account needs nothing, even after its name changes in Canvas' {
    $tagged = @(New-Tagged 'enobody5' 'Eve Nobody' '5' '209: 1 AP CSP' @($g1.Name))
    $renamed = @(Join-Students @(New-Row 'AP CSP - Mr. Levine' 'Mr. Levine - 1' 'Eve Newname' 'Newname, Eve' 'enobody5' 5))
    $plan = New-AccountPlan -Students $renamed -Accounts $tagged -ExistingGroups @($g1.Name) -Domain 'lab.example'
    Assert-Equal (@($plan.Create).Count + @($plan.Link).Count + @($plan.NewGroups).Count) 0
}
Test-Case 'a turned-off account is skipped, not recreated or turned on' {
    $plan = New-AccountPlan -Students $students -Accounts $accounts -Domain 'lab.example'
    $di = $plan.Skipped | Where-Object Student -eq 'Di Testerson'
    if (-not $di) { throw 'Di was not skipped' }
    Assert-Equal (@($plan.Create | Where-Object DisplayName -eq 'Di Testerson').Count) 0
}
Test-Case 'a login_id over 20 characters is cut to 20 for the username, kept whole for the UPN' {
    $long = @(Join-Students @(New-Row 'AP CSP - Mr. Levine' 'Mr. Levine - 1' 'Gus Longname' 'Longname, Gus' 'glongnamelongname1234' 7))
    $c = (New-AccountPlan -Students $long -Domain 'lab.example').Create[0]
    Assert-Equal $c.Username 'glongnamelongname123'
    Assert-Equal $c.Upn 'glongnamelongname1234@lab.example'
}
Test-Case 'a username taken outside the Students OU is skipped' {
    $plan = New-AccountPlan -Students @($students | Where-Object CanvasId -eq 5) -TakenUsernames @('enobody5') -Domain 'lab.example'
    Assert-Equal @($plan.Create).Count 0
    Assert-Equal @($plan.Skipped).Count 1
}
Test-Case 'a name already used by another account gets the username added' {
    $other = @(New-Tagged 'zz9' 'Someone Else' '99' '' @()); $other[0].Name = 'Eve Nobody'
    $c = (New-AccountPlan -Students @($students | Where-Object CanvasId -eq 5) -Accounts $other -Domain 'lab.example').Create[0]
    Assert-Equal $c.Name 'Eve Nobody (enobody5)'
}
Test-Case 'the plan ID is the same for the same plan and changes when the plan changes' {
    $a = New-AccountPlan -Students $students -Accounts $accounts -Domain 'lab.example'
    $b = New-AccountPlan -Students $students -Accounts $accounts -Domain 'lab.example'
    Assert-Equal $a.Id $b.Id
    $c = New-AccountPlan -Students @($students | Where-Object CanvasId -ne 5) -Accounts $accounts -Domain 'lab.example'
    if ($a.Id -eq $c.Id) { throw 'plan ID did not change' }
}
Test-Case 'slips encode names, so odd characters print as text' {
    $html = Format-Slips -Rows @([pscustomobject]@{ DisplayName = "Zoe O'Hara <b>"; Periods = '1 AP CSP'; Username = 'zohara1'; Password = 'Maple-Otter-1234' })
    if ($html -notmatch 'Zoe O&#39;Hara &lt;b&gt;') { throw 'name not encoded' }
    if ($html -notmatch 'Maple-Otter-1234') { throw 'password missing' }
    if ($html -notmatch '<html lang="en">') { throw 'page language missing' }
}

# ---- Password resets (slice 6) ----
Test-Case 'a reset needs a period or a student, never the whole roster' {
    $threw = $false
    try { Select-Students -Students $students } catch { $threw = $true }
    if (-not $threw) { throw 'a reset with no scope was allowed' }
}
Test-Case 'a period picks only students in it, and a student is found by login_id, Canvas ID or full name' {
    Assert-Equal @(Select-Students -Students $students -Period '3 AI').Count 1
    Assert-Equal (Select-Students -Students $students -Student 'BSAMPLE2').Name 'Ben Sample'
    Assert-Equal (Select-Students -Students $students -Student '3').Name 'Cy Placeholder'
    Assert-Equal (Select-Students -Students $students -Student 'ada example').CanvasId 1
    Assert-Equal @(Select-Students -Students $students -Student 'Sample').Count 0
}
Test-Case 'a reset plan targets enabled accounts and skips missing and turned-off ones' {
    $plan = New-ResetPlan -Students $students -Accounts $accounts
    Assert-Equal @($plan.Targets).Count 3
    Assert-Equal (($plan.Targets.Account | Sort-Object) -join ',') 'aexample1,BSample,cplaceholder3'
    $reasons = ($plan.Skipped | ForEach-Object { "$($_.Student): $($_.Problem)" }) -join ' | '
    if ($reasons -notmatch 'Di Testerson: Account dtesterson4 is turned off') { throw "turned-off account not skipped: $reasons" }
    if ($reasons -notmatch 'Eve Nobody: Has no account') { throw "missing account not skipped: $reasons" }
}
Test-Case 'a locked account is flagged in the reset plan, and the plan ID changes with the plan' {
    $plan = New-ResetPlan -Students $students -Accounts $accounts
    Assert-Equal (($plan.Targets | Where-Object Account -eq 'BSample').LockedOut) $true
    $other = New-ResetPlan -Students @($students | Where-Object CanvasId -eq 1) -Accounts $accounts
    if ($plan.Id -eq $other.Id) { throw 'plan ID did not change' }
    Assert-Equal $plan.Id (New-ResetPlan -Students $students -Accounts $accounts).Id
}

# ---- Older accounts to login_id usernames (#260) ----
function New-Older($Sam, $Display, $CanvasId, $Enabled = $true) {
    $a = New-Tagged $Sam $Display $CanvasId '209: 1 AP CSP' @($g1.Name)
    $a.Enabled = $Enabled; $a | Add-Member UserPrincipalName "$Sam@lab.example"; $a
}
Test-Case 'an older account is renamed to the login_id, a matching one is left alone' {
    $older = @(
        (New-Older 'BSample' 'Ben Sample' '2'),
        (New-Older 'cplaceholder3' 'Cy Placeholder' '3')
    )
    $plan = New-UsernamePlan -Students $students -Accounts $older -Domain 'lab.example'
    Assert-Equal @($plan.Targets).Count 1
    Assert-Equal $plan.Targets[0].Account 'BSample'
    Assert-Equal $plan.Targets[0].NewUsername 'bsample2'
    Assert-Equal $plan.Targets[0].NewUpn 'bsample2@lab.example'
}
Test-Case 'students without an account and turned-off accounts are not renamed' {
    $plan = New-UsernamePlan -Students $students -Accounts @(New-Older 'DTesterson' 'Di Testerson' '4' $false) -Domain 'lab.example'
    Assert-Equal @($plan.Targets).Count 0
    Assert-Equal @($plan.Skipped).Count 1
}
Test-Case 'a rename is skipped when the new username belongs to someone else' {
    $older = @((New-Older 'BSample' 'Ben Sample' '2'), (New-Older 'bsample2' 'Somebody Else' '77'))
    $plan = New-UsernamePlan -Students @($students | Where-Object CanvasId -eq 2) -Accounts $older -Domain 'lab.example'
    Assert-Equal @($plan.Targets).Count 0
    if (($plan.Skipped[0].Problem) -notmatch 'already used') { throw 'clash not reported' }
    $outside = New-UsernamePlan -Students @($students | Where-Object CanvasId -eq 2) -Accounts @(New-Older 'BSample' 'Ben Sample' '2') -TakenUsernames @('bsample2') -Domain 'lab.example'
    Assert-Equal @($outside.Targets).Count 0
}
Test-Case 'a long login_id is renamed to its first 20 characters' {
    $long = @(Join-Students @(New-Row 'AP CSP - Mr. Levine' 'Mr. Levine - 1' 'Gus Longname' 'Longname, Gus' 'glongnamelongname1234' 7))
    $plan = New-UsernamePlan -Students $long -Accounts @(New-Older 'GLongname' 'Gus Longname' '7') -Domain 'lab.example'
    Assert-Equal $plan.Targets[0].NewUsername 'glongnamelongname123'
    Assert-Equal $plan.Targets[0].NewUpn 'glongnamelongname1234@lab.example'
}

# ---- One PDF of all slips (#262) ----
function New-SlipRow($Name, $Periods, $User, $Pass) { [pscustomobject]@{ DisplayName = $Name; Periods = $Periods; Username = $User; Password = $Pass } }
Test-Case 'slips survive being written and read back, including odd characters' {
    $html = Format-Slips -Rows @(New-SlipRow "Zoe O'Hara <b>" '1 AP CSP; 3 AI' 'zohara1' 'Maple-Otter-1234')
    $back = @(Read-Slips $html)
    Assert-Equal $back.Count 1
    Assert-Equal $back[0].DisplayName "Zoe O'Hara <b>"
    Assert-Equal $back[0].Periods '1 AP CSP; 3 AI'
    Assert-Equal $back[0].Password 'Maple-Otter-1234'
}
Test-Case 'merged slips are sorted by period in number order, then last name A to Z' {
    $roster = @(
        (New-Row 'CF - Mr. Levine' 'Mr. Levine - 1-3(A)' 'Zed Early' 'Early, Zed' 'zearly1' 1),
        (New-Row 'CF - Mr. Levine' 'Mr. Levine - 1-3(A)' 'Amy Early' 'Early, Amy' 'aearly2' 2),
        (New-Row 'CF - Mr. Levine' 'Mr. Levine - 1-3(A)' 'Bob Adams' 'Adams, Bob' 'badams3' 3),
        (New-Row 'CSP - Mr. Levine' 'Mr. Levine - 4-6(A)' 'Cy Silva Gutierrez' 'Silva Gutierrez, Cy' 'csilvagutierrez4' 4),
        (New-Row 'AI - Mr. Levine' 'Mr. Levine - 10-12(A)' 'Di Baker' 'Baker, Di' 'dbaker5' 5),
        (New-Row 'CSP - Mr. Levine' 'Mr. Levine - 18-20(A)' 'Eve Zane' 'Zane, Eve' 'ezane6' 6),
        (New-Row 'CSP - Mr. Levine' 'Mr. Levine - 15-17(A)' 'Fay Young' 'Young, Fay' 'fyoung7' 7),
        (New-Row 'CSP - Mr. Levine' 'Mr. Levine - 18-20(A)' 'Gus Both' 'Both, Gus' 'gboth8' 8),
        (New-Row 'AI - Mr. Levine' 'Mr. Levine - 10-12(A)' 'Gus Both' 'Both, Gus' 'gboth8' 8)
    )
    $roster2 = @(Join-Students $roster)
    $make = { param($name, $login) $s = $roster2 | Where-Object LoginId -eq $login; New-SlipRow $name $s.Periods $login 'Aspen-Fern-1111' }
    $file1 = Format-Slips -Rows @((& $make 'Fay Young' 'fyoung7'), (& $make 'Zed Early' 'zearly1'), (& $make 'Eve Zane' 'ezane6'))
    $file2 = Format-Slips -Rows @((& $make 'Di Baker' 'dbaker5'), (& $make 'Gus Both' 'gboth8'), (& $make 'Cy Silva Gutierrez' 'csilvagutierrez4'), (& $make 'Bob Adams' 'badams3'), (& $make 'Amy Early' 'aearly2'))
    $names = @(Read-Slips (Merge-Slips -HtmlFiles @($file1, $file2) -Students $roster2) | ForEach-Object DisplayName)
    Assert-Equal ($names -join ',') 'Bob Adams,Amy Early,Zed Early,Cy Silva Gutierrez,Di Baker,Gus Both,Fay Young,Eve Zane'
}
Test-Case 'without roster data, slips sort by the last word of the name' {
    $one = Format-Slips -Rows @((New-SlipRow 'Zed Last' '4 AP CSP' 'zlast1' 'Aspen-Fern-1111'), (New-SlipRow 'Amy First' '4 AP CSP' 'afirst2' 'Bison-Kiwi-2222'), (New-SlipRow 'Max Early' '1 CF' 'mearly3' 'Cedar-Lotus-3333'))
    $names = @(Read-Slips (Merge-Slips -HtmlFiles @($one)) | ForEach-Object DisplayName)
    Assert-Equal ($names -join ',') 'Max Early,Amy First,Zed Last'
}
Test-Case 'period numbers: 1-3, 4-6, 10-12, 15-17, 18-20, and a two-period student takes the earlier' {
    $order = @('18-20(A) AP', '10-12(A) AI', '4-6(A) AP', '1-3(A) CF', '15-17(A) AP') | Sort-Object { Get-PeriodNumber $_ }
    Assert-Equal ($order -join ' | ') '1-3(A) CF | 4-6(A) AP | 10-12(A) AI | 15-17(A) AP | 18-20(A) AP'
    Assert-Equal (Get-PeriodNumber '18-20(A) AP; 10-12(A) AI') 10
}
Test-Case 'when a username is in two files, the newest slip wins' {
    $old = Format-Slips -Rows @(New-SlipRow 'Amy First' '4 AP CSP' 'afirst2' 'Oldpass-Old-0001')
    $new = Format-Slips -Rows @(New-SlipRow 'Amy First' '4 AP CSP' 'afirst2' 'Newpass-New-0002')
    $slips = @(Read-Slips (Merge-Slips -HtmlFiles @($old, $new)))
    Assert-Equal $slips.Count 1
    Assert-Equal $slips[0].Password 'Newpass-New-0002'
}

# ---- Canvas Link header in Windows PowerShell and PowerShell 7 (#258) ----
Test-Case 'a Link header finds the next page whether it is a string or a list' {
    $module = Get-Module Room209
    $text = '<https://canvas.example/api/v1/courses?page=2>; rel="next", <https://canvas.example/api/v1/courses?page=5>; rel="last"'
    Assert-Equal (& $module { param($l) Get-NextPageUrl $l } $text) 'https://canvas.example/api/v1/courses?page=2'
    $list = @('<https://canvas.example/api/v1/courses?page=1>; rel="current"', '<https://canvas.example/api/v1/courses?page=2>; rel="next"')
    Assert-Equal (& $module { param($l) Get-NextPageUrl $l } $list) 'https://canvas.example/api/v1/courses?page=2'
    Assert-Equal (& $module { param($l) Get-NextPageUrl $l } @()) ''
}

if ($script:failures) { Write-Host "`n$($script:failures) failed"; exit 1 }
Write-Host "`nall passed"
